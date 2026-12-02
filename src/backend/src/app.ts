import Fastify from 'fastify';
import {createHash} from 'node:crypto';
import { z, ZodError } from 'zod';
import type { Database } from './database.js';
import { ApiError } from './errors.js';
import { tokensEqual, type UserVerifier, type Principal } from './auth.js';
import { resources, pathId, analysisFilter, analysisItem, batchSchema, lotAssignment } from './schemas.js';

import { loadMapConfig, parseMapConfig, type MapPlans } from './spatialConfig.js';
import { registerSpatialMap } from './spatialMap.js';

export interface AppOptions {
  mapPlans?: MapPlans;
  db: Database;
  apiToken: string;
  syncToken: string;
  verifyUser?: UserVerifier;
  logger?: boolean;
}

export function buildApp(options: AppOptions) {
  const { db } = options;
  const mapPlans = options.mapPlans ?? loadMapConfig();
  const app = Fastify({
    logger: options.logger ? { redact: ['req.headers.authorization'] } : false,
    bodyLimit: 5 * 1024 * 1024,
  });
  const identities = new WeakMap<object, Principal>();
  const nodes = new WeakMap<object, number>();

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.code(422).send({ error: { code: 'invalid_data', message: 'Dados invalidos.',
        details: error.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })) } });
    }
    if (error instanceof ApiError) {
      return reply.code(error.status).send({ error: { code: error.code, message: error.message } });
    }
    const failure = error as { code?: string; statusCode?: number };
    const databaseErrors: Record<string, [number, string, string]> = {
      '23505': [409, 'duplicate_record', 'Registro ou associacao ja existente.'],
      '23503': [409, 'invalid_reference', 'Cadastro relacionado inexistente ou em uso.'],
      '23P01': [409, 'overlapping_occupancy', 'Ocupacao sobreposta para o aviario ou lote.'],
      'P0002': [404, 'not_found', 'Aviario nao encontrado.'],
      '23514': [422, 'invalid_data', 'Dados violam uma regra do cadastro.'],
      '23502': [422, 'invalid_data', 'Campo obrigatorio ausente.'],
      '22007': [422, 'invalid_data', 'Data ou horario invalido.'],
      '22008': [422, 'invalid_data', 'Data ou horario fora do intervalo.'],
    };
    const mapped = databaseErrors[failure.code ?? ''];
    if (mapped) return reply.code(mapped[0]).send({ error: { code: mapped[1], message: mapped[2] } });
    if (failure.statusCode && failure.statusCode < 500) {
      return reply.code(failure.statusCode).send({ error: { code: 'invalid_request', message: 'Requisicao invalida.' } });
    }
    // Nao registrar SQL, payload ou mensagens do driver (podem conter credenciais e dados).
    request.log.error({ failureCode: failure.code ?? 'unknown' }, 'Operacao do backend falhou.');
    return reply.code(503).send({ error: { code: 'service_unavailable', message: 'Servico temporariamente indisponivel.' } });
  });

  app.addHook('onRequest', async (request, reply) => {
    const route = request.routeOptions.url;
    if (route === '/health') return;
    const header = request.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) return reply.header('WWW-Authenticate', 'Bearer').code(401)
      .send({ error: { code: 'unauthorized', message: 'Autenticacao obrigatoria.' } });
    if (route === '/ingest-analyses') {
      if (!tokensEqual(token, options.syncToken)) throw new ApiError(401, 'unauthorized', 'Credencial invalida.');
      return;
    }
    if (route === '/node/camera-sources') {
      const hash=createHash('sha256').update(token).digest('hex');
      const result=await db.query(`SELECT t.raspberry_id FROM backend_internal.raspberry_registration_token t
        JOIN public.raspberry r ON r.id=t.raspberry_id WHERE t.token_hash=$1 AND r.active=true`,[hash]);
      if(!result.rows[0])throw new ApiError(401,'unauthorized','Credencial invalida.');
      nodes.set(request,Number(result.rows[0].raspberry_id));return;
    }
    let principal: Principal | null = null;
    if (tokensEqual(token, options.apiToken)) principal = { subject: 'service', role: 'gestor' };
    else if (options.verifyUser) principal = await options.verifyUser(token);
    if (!principal) throw new ApiError(401, 'unauthorized', 'Credencial invalida.');
    identities.set(request, principal);
  });
  app.addHook('onClose', async () => db.close());

  app.get('/health', async () => ({ status: 'ok' }));
  app.get('/ready', async () => {
    await db.query('SELECT 1');
    return { status: 'ok', database: 'connected' };
  });
  app.get('/me', async (request) => identities.get(request));

  for (const resource of resources) {
    const table = resource.table;
    const shape = resource.schema.shape;
    const columns = ['id', ...Object.keys(shape)];
    const select = columns.join(', ');
    const authorizeWrite = (request: object) => {
      if (!resource.operatorWrite && identities.get(request)?.role !== 'gestor') {
        throw new ApiError(403, 'forbidden', 'Seu perfil nao permite alterar este cadastro.');
      }
    };

    app.get(`/${resource.path}`, async (request) => {
      const { limit, offset, ...filters } = resource.list.parse(request.query);
      const values: unknown[] = [];
      const conditions = Object.entries(filters).map(([field, value]) => {
        if (field === 'archived') return `archived_at IS ${value ? 'NOT ' : ''}NULL`;
        values.push(value);
        return `${field} = $${values.length}`;
      });
      values.push(limit + 1, offset);
      const result = await db.query(`SELECT ${select} FROM public.${table}
        ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
        ORDER BY id LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
      return { data: result.rows.slice(0, limit), pagination: { limit, offset, has_more: result.rows.length > limit } };
    });

    app.get(`/${resource.path}/:id`, async (request) => {
      const { id } = pathId.parse(request.params);
      const result = await db.query(`SELECT ${select} FROM public.${table} WHERE id = $1`, [id]);
      if (!result.rows[0]) throw new ApiError(404, 'not_found', 'Cadastro nao encontrado.');
      return result.rows[0];
    });

    app.post(`/${resource.path}`, async (request, reply) => {
      authorizeWrite(request);
      const input = resource.schema.parse(request.body) as Record<string, unknown>;
      const fields = Object.keys(input);
      const placeholders = fields.map((_, index) => `$${index + 1}`).join(', ');
      const result = await db.query(`INSERT INTO public.${table} (${fields.join(', ')})
        VALUES (${placeholders}) RETURNING ${select}`, Object.values(input));
      return reply.code(201).header('Location', `/${resource.path}/${result.rows[0].id}`).send(result.rows[0]);
    });

    app.patch(`/${resource.path}/:id`, async (request) => {
      authorizeWrite(request);
      const { id } = pathId.parse(request.params);
      const input = resource.patch.parse(request.body) as Record<string, unknown>;
      const fields = Object.keys(input);
      const assignments = fields.map((field, index) => `${field} = $${index + 1}`).join(', ');
      const values = [...Object.values(input), id];
      const result = await db.query(`UPDATE public.${table} SET ${assignments}
        WHERE id = $${values.length} RETURNING ${select}`, values);
      if (!result.rows[0]) throw new ApiError(404, 'not_found', 'Cadastro nao encontrado.');
      return result.rows[0];
    });
  }

  app.post('/raspberries/:id/registration-token', async (request,reply) => {
    if (identities.get(request)?.role !== 'gestor') throw new ApiError(403,'forbidden','Seu perfil nao permite configurar dispositivos.');
    const {id}=pathId.parse(request.params);
    const {token}=z.strictObject({token:z.string().min(32).max(256).regex(/^[A-Za-z0-9_-]+$/)}).parse(request.body);
    if(tokensEqual(token,options.apiToken) || tokensEqual(token,options.syncToken))throw new ApiError(422,'invalid_data','Use uma credencial exclusiva para o dispositivo.');
    const device=await db.query('SELECT id FROM public.raspberry WHERE id=$1 AND active=true',[id]);
    if(!device.rows[0])throw new ApiError(404,'not_found','Dispositivo indisponivel.');
    await db.query(`INSERT INTO backend_internal.raspberry_registration_token (raspberry_id,token_hash) VALUES ($1,$2)
      ON CONFLICT (raspberry_id) DO UPDATE SET token_hash=EXCLUDED.token_hash,updated_at=now()`,[id,createHash('sha256').update(token).digest('hex')]);
    return reply.code(204).send();
  });

  app.post('/node/camera-sources', async request => {
    const raspberry_id=nodes.get(request);
    if(!raspberry_id)throw new ApiError(401,'unauthorized','Credencial invalida.');
    const input=z.strictObject({source_key:z.string().min(1).max(200).regex(/^[a-zA-Z0-9_.:/-]+$/).refine(value=>!value.includes('://')),
      label:z.string().trim().min(1).max(255).refine(value=>!value.includes('://')),available:z.boolean()}).parse(request.body);
    const {rows}=await db.query(`INSERT INTO public.camera_source (raspberry_id,source_key,label,origin,available,last_seen)
      VALUES ($1,$2,$3,'device',$4,now()) ON CONFLICT (raspberry_id,source_key) DO UPDATE
      SET label=EXCLUDED.label,available=EXCLUDED.available,last_seen=now()
      WHERE public.camera_source.origin='device' RETURNING id,camera_id`,[raspberry_id,input.source_key,input.label,input.available]);
    if(!rows[0])throw new ApiError(409,'duplicate_record','Identificador reservado para exemplo.');
    const assigned=rows[0].camera_id ? await db.query(`SELECT c.id FROM public.camera c JOIN public.aviary a ON a.id=c.aviary_id
      WHERE c.id=$1 AND c.active=true AND a.map_hidden=false`,[rows[0].camera_id]) : {rows:[]};
    return {source_id:rows[0].id,camera_id:assigned.rows[0]?.id ?? null};
  });

  app.get('/camera-status', async request => {
    const {limit,offset}=z.strictObject({limit:z.coerce.number().int().min(1).max(100).default(50),offset:z.coerce.number().int().min(0).default(0)}).parse(request.query);
    const {rows}=await db.query(`SELECT c.id,c.name,c.model,c.aviary_id,a.name AS aviary_name,c.raspberry_id,r.name AS device_name,
      s.id AS source_id,s.source_key,s.origin,s.last_seen,
      CASE WHEN s.id IS NULL THEN 'unknown' WHEN s.origin='example' THEN 'example'
        WHEN s.available AND r.active AND s.last_seen >= now() - interval '2 minutes' THEN 'available' ELSE 'offline' END AS source_status,
      CASE WHEN s.id IS NULL THEN 'unknown' WHEN s.origin='example' THEN 'example'
        WHEN NOT r.active OR s.last_seen < now() - interval '2 minutes' THEN 'node_unreachable'
        WHEN s.available THEN 'healthy' ELSE 'no_frames' END AS health_status
      FROM public.camera c JOIN public.aviary a ON a.id=c.aviary_id JOIN public.raspberry r ON r.id=c.raspberry_id
      LEFT JOIN public.camera_source s ON s.camera_id=c.id
      WHERE c.active=true AND a.map_hidden=false ORDER BY c.id LIMIT $1 OFFSET $2`,[limit+1,offset]);
    return {data:rows.slice(0,limit),pagination:{limit,offset,has_more:rows.length>limit}};
  });

  app.get('/camera-sources', async request => {
    const {limit,offset,include_offline}=z.strictObject({limit:z.coerce.number().int().min(1).max(100).default(50),offset:z.coerce.number().int().min(0).default(0),include_offline:z.enum(['true','false']).default('false')}).parse(request.query);
    const {rows}=await db.query(`SELECT s.id,s.raspberry_id,s.source_key,COALESCE(s.custom_name,s.label) AS label,s.model,s.origin,s.last_seen,
      CASE WHEN s.origin='example' THEN 'example'
        WHEN NOT r.active OR s.last_seen < now() - interval '2 minutes' THEN 'node_unreachable'
        WHEN s.available THEN 'healthy' ELSE 'no_frames' END AS health_status
      FROM public.camera_source s JOIN public.raspberry r ON r.id=s.raspberry_id
      WHERE s.camera_id IS NULL AND ($3::boolean OR (s.available=true AND r.active=true
        AND (s.origin='example' OR s.last_seen >= now() - interval '2 minutes'))) ORDER BY s.id LIMIT $1 OFFSET $2`,[limit+1,offset,include_offline==='true']);
    return {data:rows.slice(0,limit),pagination:{limit,offset,has_more:rows.length>limit}};
  });
  app.patch('/camera-sources/:id', async request => {
    if (identities.get(request)?.role !== 'gestor') throw new ApiError(403,'forbidden','Seu perfil nao permite alterar cameras.');
    const {id}=pathId.parse(request.params);
    const input=z.strictObject({name:z.string().trim().min(1).max(255).optional(),model:z.string().trim().min(1).max(255).nullable().optional()})
      .refine(value=>value.name!==undefined || value.model!==undefined).parse(request.body);
    const {rows}=await db.query(`UPDATE public.camera_source SET
      custom_name=CASE WHEN $2 THEN $3 ELSE custom_name END,
      model=CASE WHEN $4 THEN $5 ELSE model END
      WHERE id=$1 AND camera_id IS NULL
      RETURNING id,raspberry_id,source_key,COALESCE(custom_name,label) AS label,model,origin,last_seen`,
      [id,input.name!==undefined,input.name ?? null,input.model!==undefined,input.model ?? null]);
    if(!rows[0])throw new ApiError(409,'camera_unavailable','Camera indisponivel ou ja posicionada. Atualize a pagina.');
    return rows[0];
  });
  // O registrador informa um identificador estável; URLs e credenciais não fazem parte deste cadastro.
  app.post('/camera-sources', async request => {
    if (identities.get(request)?.role !== 'gestor') throw new ApiError(403,'forbidden','Seu perfil nao permite registrar fontes.');
    const input=z.strictObject({raspberry_id:z.number().int().positive(),source_key:z.string().min(1).max(200).regex(/^[a-zA-Z0-9_.:/-]+$/).refine(value=>!value.includes('://')),
      label:z.string().trim().min(1).max(255),available:z.boolean().default(true)}).parse(request.body);
    const active=await db.query('SELECT id FROM public.raspberry WHERE id=$1 AND active=true',[input.raspberry_id]);
    if (!active.rows[0]) throw new ApiError(422,'invalid_data','Dispositivo indisponivel.');
    const result=await db.query(`INSERT INTO public.camera_source (raspberry_id,source_key,label,origin,available,last_seen)
      VALUES ($1,$2,$3,'device',$4,now()) ON CONFLICT (raspberry_id,source_key) DO UPDATE
      SET label=EXCLUDED.label,available=EXCLUDED.available,last_seen=now()
      WHERE public.camera_source.origin='device' RETURNING id,raspberry_id,source_key,label,origin,available,camera_id`,
      [input.raspberry_id,input.source_key,input.label,input.available]);
    if (!result.rows[0]) throw new ApiError(409,'duplicate_record','Identificador reservado para exemplo.');
    return result.rows[0];
  });
  app.post('/camera-sources/:id/associate', async (request,reply) => {
    const {id}=pathId.parse(request.params);
    const {aviary_id}=z.strictObject({aviary_id:z.number().int().positive()}).parse(request.body);
    const result=await db.transaction(async tx=>{
      const {rows}=await tx.query(`SELECT s.id,COALESCE(s.custom_name,s.label) AS label,s.model,s.origin,s.source_key,s.camera_id,s.available,s.raspberry_id,r.active,
        s.last_seen >= now() - interval '2 minutes' AS recently_seen
        FROM public.camera_source s JOIN public.raspberry r ON r.id=s.raspberry_id WHERE s.id=$1 FOR UPDATE OF s`,[id]);
      const source=rows[0];
      if (!source) throw new ApiError(404,'not_found','Camera indisponivel.');
      if (!source.available || !source.active || source.camera_id || (source.origin==='device' && !source.recently_seen)) throw new ApiError(409,'camera_unavailable','Camera indisponivel ou ja associada.');
      const aviary=await tx.query('SELECT id FROM public.aviary WHERE id=$1 AND map_hidden=false',[aviary_id]);
      if (!aviary.rows[0]) throw new ApiError(404,'not_found','Aviario nao encontrado.');
      const created=await tx.query(`INSERT INTO public.camera (name,model,raspberry_id,aviary_id) VALUES ($1,$2,$3,$4)
        RETURNING id,name,model,raspberry_id,aviary_id,active`,[source.label,source.model,source.raspberry_id,aviary_id]);
      await tx.query('UPDATE public.camera_source SET camera_id=$1 WHERE id=$2',[created.rows[0].id,id]);
      return {camera:created.rows[0],source:{id:source.id,origin:source.origin,source_key:source.source_key}};
    });
    return reply.code(201).send(result);
  });

  app.post('/cameras/:id/unassign', async request => {
    if (identities.get(request)?.role !== 'gestor') throw new ApiError(403,'forbidden','Seu perfil nao permite alterar o mapa.');
    const {id}=pathId.parse(request.params);
    return db.transaction(async tx=>{
      const {rows}=await tx.query(`SELECT c.id,c.name,c.model,c.aviary_id,s.id AS source_id,s.raspberry_id,s.source_key,s.label,s.origin
        FROM public.camera c LEFT JOIN public.camera_source s ON s.camera_id=c.id
        WHERE c.id=$1 AND c.active=true FOR UPDATE OF c`,[id]);
      const camera=rows[0];
      if(!camera)throw new ApiError(404,'not_found','Camera associada nao encontrada.');
      if(camera.source_id){
        const locked=await tx.query('SELECT id FROM public.camera_source WHERE id=$1 AND camera_id=$2 FOR UPDATE',[camera.source_id,id]);
        if(!locked.rows[0])throw new ApiError(409,'camera_unavailable','A fonte da camera mudou.');
      }
      const stored=await tx.query('SELECT config FROM public.aviary_map_config WHERE aviary_id=$1 FOR UPDATE',[camera.aviary_id]);
      const fallback=mapPlans.get(Number(camera.aviary_id));
      const config=(stored.rows[0]?.config ?? (fallback ? {...fallback,cameras:fallback.cameras.map(({project:_project,...item})=>item)} : null)) as {cameras:{camera_id:number}[];[key:string]:unknown} | null;
      if(config){
        const updated={...config,cameras:config.cameras.filter((item:{camera_id:number})=>item.camera_id!==id)};
        await tx.query(`INSERT INTO public.aviary_map_config (aviary_id,config) VALUES ($1,$2::jsonb)
          ON CONFLICT (aviary_id) DO UPDATE SET config=EXCLUDED.config,updated_at=now()`,[camera.aviary_id,JSON.stringify(updated)]);
      }
      if(camera.source_id)await tx.query('UPDATE public.camera_source SET camera_id=NULL,custom_name=$2,model=$3 WHERE id=$1',[camera.source_id,camera.name,camera.model]);
      await tx.query('UPDATE public.camera SET active=false WHERE id=$1',[id]);
      await tx.query(`INSERT INTO backend_internal.detached_camera_source (camera_id,source_id,config_entry) VALUES ($1,$2,$3::jsonb)
        ON CONFLICT (camera_id) DO UPDATE SET source_id=EXCLUDED.source_id,config_entry=EXCLUDED.config_entry`,
        [id,camera.source_id,JSON.stringify(config?.cameras.find(item=>item.camera_id===id) ?? null)]);
      return {source:camera.source_id ? {id:camera.source_id,raspberry_id:camera.raspberry_id,source_key:camera.source_key,label:camera.name ?? camera.label,model:camera.model,origin:camera.origin} : null};
    });
  });

  app.post('/cameras/:id/restore', async request => {
    if (identities.get(request)?.role !== 'gestor') throw new ApiError(403,'forbidden','Seu perfil nao permite alterar o mapa.');
    const {id}=pathId.parse(request.params);
    const {source_id}=z.strictObject({source_id:z.number().int().positive().nullable()}).parse(request.body);
    return db.transaction(async tx=>{
      const {rows}=await tx.query(`SELECT c.active,c.aviary_id,s.camera_id,a.map_hidden,d.config_entry FROM public.camera c
        JOIN backend_internal.detached_camera_source d ON d.camera_id=c.id
        LEFT JOIN public.camera_source s ON s.id=d.source_id
        JOIN public.aviary a ON a.id=c.aviary_id
        WHERE c.id=$1 AND d.source_id IS NOT DISTINCT FROM $2 FOR UPDATE OF c,a`,[id,source_id]);
      if(!rows[0])throw new ApiError(404,'not_found','Associacao original nao encontrada.');
      if(rows[0].active || rows[0].camera_id || rows[0].map_hidden)throw new ApiError(409,'camera_unavailable','A camera ou o aviario mudou. Nao foi possivel restaurar.');
      if(source_id){
        const locked=await tx.query('SELECT camera_id FROM public.camera_source WHERE id=$1 FOR UPDATE',[source_id]);
        if(!locked.rows[0] || locked.rows[0].camera_id)throw new ApiError(409,'camera_unavailable','A fonte da camera mudou.');
        await tx.query('UPDATE public.camera SET active=true,name=COALESCE(s.custom_name,s.label),model=s.model FROM public.camera_source s WHERE public.camera.id=$1 AND s.id=$2',[id,source_id]);
        await tx.query('UPDATE public.camera_source SET camera_id=$1 WHERE id=$2',[id,source_id]);
      }else await tx.query('UPDATE public.camera SET active=true WHERE id=$1',[id]);
      if(rows[0].config_entry){
        const stored=await tx.query('SELECT config FROM public.aviary_map_config WHERE aviary_id=$1 FOR UPDATE',[rows[0].aviary_id]);
        const config=stored.rows[0]?.config as {cameras:{camera_id:number}[];[key:string]:unknown} | undefined;
        if(config)await tx.query('UPDATE public.aviary_map_config SET config=$2::jsonb,updated_at=now() WHERE aviary_id=$1',
          [rows[0].aviary_id,JSON.stringify({...config,cameras:[...config.cameras.filter(item=>item.camera_id!==id),rows[0].config_entry]})]);
      }
      return {ok:true};
    });
  });

  app.post('/aviaries/:id/map-visibility', async request => {
    if (identities.get(request)?.role !== 'gestor') throw new ApiError(403,'forbidden','Seu perfil nao permite alterar o mapa.');
    const {id}=pathId.parse(request.params);
    const {visible}=z.strictObject({visible:z.boolean()}).parse(request.body);
    return db.transaction(async tx=>{
      const {rows}=await tx.query('SELECT map_hidden FROM public.aviary WHERE id=$1 FOR UPDATE',[id]);
      if(!rows[0])throw new ApiError(404,'not_found','Aviario nao encontrado.');
      if(Boolean(rows[0].map_hidden)===!visible)throw new ApiError(409,'conflict','O aviario ja esta nessa situacao.');
      if(!visible){
        const cameras=await tx.query(`SELECT c.id,s.id AS source_id FROM public.camera c LEFT JOIN public.camera_source s ON s.camera_id=c.id
          WHERE c.aviary_id=$1 AND c.active=true FOR UPDATE OF c`,[id]);
        for(const camera of cameras.rows){
          if(camera.source_id){
            const source=await tx.query('SELECT id FROM public.camera_source WHERE id=$1 AND camera_id=$2 FOR UPDATE',[camera.source_id,camera.id]);
            if(!source.rows[0])throw new ApiError(409,'camera_unavailable','A fonte da camera mudou.');
          }
          await tx.query('INSERT INTO backend_internal.hidden_aviary_camera (aviary_id,camera_id,source_id) VALUES ($1,$2,$3)',[id,camera.id,camera.source_id]);
          if(camera.source_id)await tx.query('UPDATE public.camera_source SET camera_id=NULL,custom_name=c.name,model=c.model FROM public.camera c WHERE public.camera_source.id=$1 AND public.camera_source.camera_id=$2 AND c.id=$2',[camera.source_id,camera.id]);
          await tx.query('UPDATE public.camera SET active=false WHERE id=$1',[camera.id]);
        }
      }else{
        const cameras=await tx.query(`SELECT h.camera_id,h.source_id,c.active,s.camera_id AS assigned FROM backend_internal.hidden_aviary_camera h
          JOIN public.camera c ON c.id=h.camera_id LEFT JOIN public.camera_source s ON s.id=h.source_id
          WHERE h.aviary_id=$1 FOR UPDATE OF c`,[id]);
        if(cameras.rows.some(camera=>camera.active || camera.assigned))throw new ApiError(409,'camera_unavailable','Uma fonte ja foi associada a outra camera.');
        for(const camera of cameras.rows){
          if(camera.source_id){
            const locked=await tx.query('SELECT camera_id FROM public.camera_source WHERE id=$1 FOR UPDATE',[camera.source_id]);
            if(!locked.rows[0] || locked.rows[0].camera_id)throw new ApiError(409,'camera_unavailable','Uma fonte ja foi associada a outra camera.');
            await tx.query('UPDATE public.camera SET active=true,name=COALESCE(s.custom_name,s.label),model=s.model FROM public.camera_source s WHERE public.camera.id=$1 AND s.id=$2',[camera.camera_id,camera.source_id]);
            await tx.query('UPDATE public.camera_source SET camera_id=$1 WHERE id=$2',[camera.camera_id,camera.source_id]);
          }else await tx.query('UPDATE public.camera SET active=true WHERE id=$1',[camera.camera_id]);
        }
        await tx.query('DELETE FROM backend_internal.hidden_aviary_camera WHERE aviary_id=$1',[id]);
      }
      await tx.query('UPDATE public.aviary SET map_hidden=$2 WHERE id=$1',[id,!visible]);
      return {ok:true};
    });
  });

  app.get('/aviaries/:id/lot-assignments', async (request) => {
    const { id } = pathId.parse(request.params);
    const aviary = await db.query('SELECT id FROM public.aviary WHERE id = $1', [id]);
    if (!aviary.rows[0]) throw new ApiError(404, 'not_found', 'Aviario nao encontrado.');
    const { rows } = await db.query(`SELECT id, aviary_id, lot_id, started_at, ended_at, recorded_at, origin
      FROM public.aviary_lot_assignment WHERE aviary_id = $1 ORDER BY started_at, id`, [id]);
    return { data: rows };
  });

  app.post('/aviaries/:id/lot-assignments', async (request) => {
    if (identities.get(request)?.role !== 'gestor') {
      throw new ApiError(403, 'forbidden', 'Seu perfil nao permite alterar a ocupacao.');
    }
    const { id } = pathId.parse(request.params);
    const input = lotAssignment.parse(request.body);
    const { rows } = await db.query('SELECT * FROM public.assign_aviary_lot($1, $2, $3::timestamptz)',
      [id, input.lot_id, input.effective_at]);
    return rows[0];
  });

  app.post('/ingest-analyses', async (request) => {
    const batch = batchSchema.parse(request.body);
    const analyses: unknown[] = [];
    const rejected: { id: string | null; reason: string }[] = [];
    for (const item of batch.analyses) {
      const parsed = analysisItem.safeParse(item);
      if (parsed.success) analyses.push(parsed.data);
      else {
        const rawId = item && typeof item === 'object' ? (item as Record<string, unknown>).analise_id : null;
        rejected.push({ id: typeof rawId === 'string' && rawId.length <= 128 ? rawId : null, reason: 'item_invalido' });
      }
    }
    if (!analyses.length) return { accepted_analysis_ids: [], rejected };
    const { rows } = await db.query('SELECT public.ingest_analyses($1::jsonb) AS result',
      [JSON.stringify({ schema_version: 1, analyses })]);
    const result = rows[0].result as { accepted_analysis_ids: string[]; rejected: typeof rejected };
    return { accepted_analysis_ids: result.accepted_analysis_ids, rejected: [...rejected, ...result.rejected] };
  });

  app.get('/analyses', async (request) => {
    const { limit, offset, from, to, ...filters } = analysisFilter.parse(request.query);
    const values: unknown[] = [];
    const conditions = Object.entries(filters).map(([field, value]) => {
      values.push(value);
      return `a.${field} = $${values.length}`;
    });
    for (const [operator, value] of [['>=', from], ['<', to]] as const) {
      if (value) {
        values.push(value);
        conditions.push(`a.captured_at ${operator} $${values.length}`);
      }
    }
    values.push(limit + 1, offset);
    const result = await db.query(`SELECT a.id, a.camera_id, a.aviary_id, a.lot_id,
      a.lot_assignment_id, a.lot_association_status, a.camera_activation_status, a.frame_id,
      a.captured_at, a.processed_at, a.received_at, a.status, a.status_reason,
      a.visible_birds, a.assigned_total, a.unassigned_birds, a.model_version,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('level_id', l.level_id,
        'bird_count', l.bird_count, 'percent', l.percent) ORDER BY l.level_id)
        FROM public.analysis_level_count l WHERE l.analysis_id = a.id), '[]'::jsonb) AS levels
      FROM public.analysis a ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
      ORDER BY a.captured_at DESC NULLS LAST, a.processed_at DESC, a.id
      LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
    return { data: result.rows.slice(0, limit), pagination: { limit, offset, has_more: result.rows.length > limit } };
  });

  app.get('/analyses/:id', async (request) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const { rows } = await db.query('SELECT * FROM public.analysis WHERE id = $1', [id]);
    if (!rows[0]) throw new ApiError(404, 'not_found', 'Analise nao encontrada.');
    const levels = await db.query(`SELECT level_id, bird_count, percent FROM public.analysis_level_count
      WHERE analysis_id = $1 ORDER BY level_id`, [id]);
    return { ...rows[0], levels: levels.rows };
  });

  app.get('/aviaries/:id/map-configuration', async request => {
    const {id} = pathId.parse(request.params);
    const aviary = await db.query('SELECT id FROM public.aviary WHERE id=$1', [id]);
    if (!aviary.rows[0]) throw new ApiError(404, 'not_found', 'Aviario nao encontrado.');
    const stored = await db.query('SELECT config FROM public.aviary_map_config WHERE aviary_id=$1', [id]);
    if (stored.rows[0]) return stored.rows[0].config;
    const fallback=mapPlans.get(id);
    return fallback ? {...fallback,cameras:fallback.cameras.map(({project: _project,...camera})=>camera)} : null;
  });
  app.put('/aviaries/:id/map-configuration', async request => {
    if (identities.get(request)?.role !== 'gestor') throw new ApiError(403, 'forbidden', 'Seu perfil nao permite alterar o mapa.');
    const {id} = pathId.parse(request.params);
    let plan;
    try {
      const parsed = parseMapConfig({aviaries:[request.body]});
      plan = parsed.get(id);
      if (!plan) throw new Error('aviario diferente');
      if (new Set(plan.cameras.map(camera=>camera.camera_id)).size !== plan.cameras.length) throw new Error('camera repetida');
    } catch { throw new ApiError(422, 'invalid_data', 'Configuracao do mapa invalida.'); }
    const aviary = await db.query('SELECT id FROM public.aviary WHERE id=$1', [id]);
    if (!aviary.rows[0]) throw new ApiError(404, 'not_found', 'Aviario nao encontrado.');
    const cameras = await db.query('SELECT id FROM public.camera WHERE aviary_id=$1 AND active=true', [id]);
    const ids = new Set(cameras.rows.map(row=>Number(row.id)));
    const layoutIds=plan.layout?.cameras?.map(camera=>camera.camera_id) ?? [];
    if (new Set(layoutIds).size!==layoutIds.length || plan.cameras.some(camera=>!ids.has(camera.camera_id)) ||
      layoutIds.some(cameraId=>!ids.has(cameraId)) || plan.uncalibrated_cameras?.some(cameraId=>!ids.has(cameraId)))
      throw new ApiError(422, 'invalid_data', 'A camera nao pertence a este aviario.');
    await db.query(`INSERT INTO public.aviary_map_config (aviary_id,config) VALUES ($1,$2::jsonb)
      ON CONFLICT (aviary_id) DO UPDATE SET config=EXCLUDED.config,
      updated_at=CASE WHEN (public.aviary_map_config.config - 'layout' - 'uncalibrated_cameras') IS DISTINCT FROM (EXCLUDED.config - 'layout' - 'uncalibrated_cameras')
        THEN now() ELSE public.aviary_map_config.updated_at END`, [id, JSON.stringify(request.body)]);
    return {status:'ok'};
  });
  registerSpatialMap(app, db, mapPlans);
  return app;
}
