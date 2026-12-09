// Ensaio local com duas vistas derivadas de um único quadro e geometria simulada.
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdtemp, rm, writeFile, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {buildApp} from '../src/app.js';
import {migrate} from '../src/migrate.js';
import {loadMapConfig, parseMapConfig} from '../src/spatialConfig.js';
import {testDatabase} from '../tests/helpers.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const pythonRoot = join(root, 'src');
const fixture = join(root, 'src/backend/tests/fixtures/duas-vistas.json');
const testImage = process.env.TEST_IMAGE ?? join(root, '../../dados/quadros/video-34s-08s.jpg');
const previewPort = process.env.PREVIEW_PORT ?? '4181';
if (!/^\d+$/.test(previewPort) || Number(previewPort) < 1024 || Number(previewPort) > 65535) {
  throw new Error('Porta de prévia inválida.');
}
const db = testDatabase(process.env.RAIAR_BENCH_DATA_DIR);
const apiToken = randomBytes(32).toString('hex');
const syncToken = randomBytes(32).toString('hex');
const plans = loadMapConfig(fixture);
const app = buildApp({db, apiToken, syncToken, mapPlans: plans});
const workspace = await mkdtemp(join(tmpdir(), 'raiar-mapa-'));
const headers = {Authorization: `Bearer ${apiToken}`};
const dataRoot = join(root, '../../dados');
const sources = [
  {id:'recorte-1', label:'Visita · quadro agrupado, recorte 1', path:join(workspace,'camera-1.jpg'), width:1280,height:1080},
  {id:'recorte-2', label:'Visita · quadro agrupado, recorte 2', path:join(workspace,'camera-2.jpg'), width:1280,height:1080},
  {id:'agrupadas', label:'Visita · pintainhas agrupadas', path:join(dataRoot,'quadros/video-34s-08s.jpg'),width:1920,height:1080},
  {id:'dispersas', label:'Visita · pintainhas dispersas', path:join(dataRoot,'quadros/video-21s-08s.jpg'),width:1920,height:1080},
  ...([1,2] as const).flatMap(n => [
    {id:`superior-${n}`,label:`Exemplo · vista superior ${n}`,path:join(dataRoot,`teste-cameras-superiores/camera-${n}.png`),width:1672,height:941},
    {id:`perspectiva-${n}`,label:`Exemplo · perspectiva ${n}`,path:join(dataRoot,`teste-cameras-perspectivas/camera-${n}.png`),width:n===1?1672:1774,height:n===1?941:887},
    {id:`aviario-${n}`,label:`Exemplo · aviário ${n}`,path:join(dataRoot,`teste-cameras-ficticias-aviario/camera-${n}.jpg`),width:1280,height:1080},
    {id:`ficticia-${n}`,label:`Exemplo · cenário ${n}`,path:join(dataRoot,`teste-cameras-ficticias/camera-${n}.jpg`),width:1280,height:1080},
  ]),
];
let activeSources = ['recorte-1','recorte-2'];
const sourcesByAviary = new Map<number,Map<number,string>>([[1,new Map([[1,'recorte-1'],[2,'recorte-2']])]]);
let applying = false;

try {
  await migrate(db);
  await db.query(`CREATE TABLE IF NOT EXISTS backend_internal.bench_camera_source (
    camera_id integer PRIMARY KEY REFERENCES public.camera(id), aviary_id integer NOT NULL REFERENCES public.aviary(id),
    source text NOT NULL)`);
  const existing=await db.query('SELECT id FROM public.aviary ORDER BY id LIMIT 1');
  const fresh=existing.rows.length===0;
  if (fresh) {
    await db.query(`INSERT INTO public.raspberry (name,hostname) VALUES ('Nó de bancada','bancada');
      INSERT INTO public.aviary (name,number,type) VALUES ('Aviário 1',1,'rearing');
      INSERT INTO public.camera (name,raspberry_id,aviary_id) VALUES ('Câmera 1',1,1),('Câmera 2',1,1);
      INSERT INTO backend_internal.bench_camera_source (camera_id,aviary_id,source) VALUES (1,1,'recorte-1'),(2,1,'recorte-2');`);
  }
  // As entradas de exemplo representam câmeras disponíveis só nesta bancada local.
  for (const source of sources) await db.query(`INSERT INTO public.camera_source (raspberry_id,source_key,label,origin)
    VALUES (1,$1,$2,'example') ON CONFLICT (raspberry_id,source_key) DO UPDATE SET label=EXCLUDED.label`,
    [`example:${source.id}`,source.label]);
  await db.query(`UPDATE public.camera_source s SET camera_id=b.camera_id
    FROM backend_internal.bench_camera_source b JOIN public.camera c ON c.id=b.camera_id AND c.active=true
    WHERE s.raspberry_id=1 AND s.source_key='example:'||b.source AND s.camera_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM public.camera_source existing WHERE existing.camera_id=b.camera_id)`);
  const savedSources=await db.query('SELECT b.aviary_id,b.camera_id,b.source FROM backend_internal.bench_camera_source b JOIN public.camera c ON c.id=b.camera_id AND c.active=true');
  sourcesByAviary.clear();
  for (const row of savedSources.rows) {
    const aviaryId=Number(row.aviary_id), cameraId=Number(row.camera_id);
    if (!sourcesByAviary.has(aviaryId)) sourcesByAviary.set(aviaryId,new Map());
    sourcesByAviary.get(aviaryId)!.set(cameraId,String(row.source));
  }
  activeSources=[sourcesByAviary.get(1)?.get(1) ?? 'recorte-1',sourcesByAviary.get(1)?.get(2) ?? 'recorte-2'];
  // Exclusivo desta bancada local; não integra uma rota de imagens no backend do produto.
  app.get('/bench/camera-frame', async (_request, reply) => {
    const image = await readFile(testImage);
    return reply.type('image/jpeg').header('Cache-Control', 'no-store').send(image);
  });
  app.get('/bench/view/:number', async (request, reply) => {
    const number = Number((request.params as {number: string}).number);
    if (number !== 1 && number !== 2) return reply.code(404).send();
    const source = sources.find(item => item.id === activeSources[number - 1])!;
    return reply.type(source.path.endsWith('.png') ? 'image/png' : 'image/jpeg').header('Cache-Control', 'no-store')
      .send(await readFile(source.path));
  });
  app.get('/bench/sources', async () => ({
    sources:sources.map(({id,label,width,height}) => ({id,label,width,height})), active:activeSources,
  }));
  app.get('/bench/source-image/:id', async (request, reply) => {
    const source=sources.find(item => item.id === (request.params as {id:string}).id);
    if (!source) return reply.code(404).send();
    return reply.type(source.path.endsWith('.png') ? 'image/png' : 'image/jpeg')
      .header('Cache-Control','no-store').send(await readFile(source.path));
  });
  app.get('/bench/aviaries/:id/sources', async request => {
    const id=Number((request.params as {id:string}).id);
    const assigned=await db.query(`SELECT s.camera_id,s.source_key FROM public.camera_source s
      JOIN public.camera c ON c.id=s.camera_id WHERE c.aviary_id=$1 AND s.origin='example'`,[id]);
    return {sources:sources.map(({id,label,width,height})=>({id,label,width,height})),
      active:Object.fromEntries(sourcesByAviary.get(id) ?? []),
      assigned:Object.fromEntries(assigned.rows.map(row=>[String(row.camera_id),String(row.source_key).slice(8)]))};
  });
  app.get('/bench/aviaries/:id/view/:camera', async (request,reply) => {
    const params=request.params as {id:string;camera:string};
    const sourceId=sourcesByAviary.get(Number(params.id))?.get(Number(params.camera));
    const source=sources.find(item=>item.id===sourceId);
    if (!source) return reply.code(404).send();
    return reply.type(source.path.endsWith('.png') ? 'image/png' : 'image/jpeg')
      .header('Cache-Control','no-store').send(await readFile(source.path));
  });
  app.get('/bench/aviaries/:id/calibration', async request => {
    const id=Number((request.params as {id:string}).id);
    const saved=await db.query('SELECT config FROM public.aviary_map_config WHERE aviary_id=$1',[id]);
    const plan=saved.rows[0] ? parseMapConfig({aviaries:[saved.rows[0].config]}).get(id) : plans.get(id);
    if (!plan) return {cameras:[]};
    return {length_m:plan.length_m,width_m:plan.width_m,cameras:plan.cameras.map(camera=>({
      camera_id:camera.camera_id,plane:camera.plane,largura_px:camera.largura_px,altura_px:camera.altura_px}))};
  });
  app.post('/bench/aviaries/:id/apply', async (request,reply) => {
    if (applying) return reply.code(409).send({error:'Já existe um processamento em andamento.'});
    const id=Number((request.params as {id:string}).id);
    const body=request.body as {configuration?:unknown;sources?:{camera_id:number;source:string}[]};
    if (!Number.isSafeInteger(id) || id<1 || !body || !Array.isArray(body.sources) || !body.sources.length || body.sources.length>128)
      return reply.code(422).send({error:'Adicione ao menos uma câmera.'});
    let plan;
    try {
      const parsed=parseMapConfig(body.configuration); plan=parsed.get(id);
      if (parsed.size!==1 || !plan || plan.cameras.length!==body.sources.length ||
        new Set(body.sources.map(item=>item.camera_id)).size!==body.sources.length ||
        plan.cameras.some(camera=>{
          const selection=body.sources!.find(item=>item.camera_id===camera.camera_id);
          const source=sources.find(item=>item.id===selection?.source);
          return !source || camera.calibracao_id!=='duas-vistas-v1' || camera.largura_px!==source.width || camera.altura_px!==source.height;
        })) throw new Error('invalid');
    } catch { return reply.code(422).send({error:'Posicionamento ou imagens inválidos.'}); }
    const rows=await db.query('SELECT id FROM public.camera WHERE aviary_id=$1 AND active=true',[id]);
    const validIds=new Set(rows.rows.map(row=>Number(row.id)));
    if (plan.cameras.some(camera=>!validIds.has(camera.camera_id))) return reply.code(422).send({error:'Câmera não pertence a este aviário.'});
    const previous=sourcesByAviary.get(id);
    const unchanged=previous && previous.size===body.sources.length && body.sources.every(item=>previous.get(item.camera_id)===item.source);
    applying=true;
    let runDir:string|undefined;
    try {
      if (!unchanged) {
        runDir=await mkdtemp(join(workspace,'processamento-'));
        const cameras=body.sources.map(item=>({id:item.camera_id,path:sources.find(source=>source.id===item.source)!.path}));
        const worker=spawn(process.env.PYTHON ?? 'python3',[join(pythonRoot,'chicken_yolo/tests/two_independent_views_seed.py'),runDir],{
          env:{...process.env,PYTHONPATH:pythonRoot,RAIAR_SYNC_URL:url+'/ingest-analyses',RAIAR_SYNC_TOKEN:syncToken,
            TEST_CAMERAS_JSON:JSON.stringify(cameras),TEST_CALIBRATION_ID:'duas-vistas-v1',YOLO_OFFLINE:'true',YOLO_AUTOINSTALL:'false',
            HF_HUB_OFFLINE:'1',MPLBACKEND:'Agg',OPENBLAS_NUM_THREADS:'2',OMP_NUM_THREADS:'2'},stdio:'inherit',
        });
        const result=await new Promise<number|null>((resolve,reject)=>{worker.once('error',reject);worker.once('exit',resolve);});
        if (result!==0) return reply.code(500).send({error:'Não foi possível analisar as imagens selecionadas.'});
      }
      const raw=(body.configuration as {aviaries:unknown[]}).aviaries[0];
      // Na bancada sem histórico, aplicar também ao último quadro analisado.
      await db.transaction(async tx=>{
        await tx.query(`INSERT INTO public.aviary_map_config (aviary_id,config,updated_at)
          VALUES ($1,$2::jsonb,COALESCE((SELECT max(captured_at) FROM public.analysis WHERE aviary_id=$1),now()))
          ON CONFLICT (aviary_id) DO UPDATE SET config=EXCLUDED.config,updated_at=EXCLUDED.updated_at`,[id,JSON.stringify(raw)]);
        await tx.query('DELETE FROM backend_internal.bench_camera_source WHERE aviary_id=$1',[id]);
        for (const item of body.sources!) await tx.query(
          'INSERT INTO backend_internal.bench_camera_source (camera_id,aviary_id,source) VALUES ($1,$2,$3)',
          [item.camera_id,id,item.source]);
      });
      plans.set(id,plan);
      sourcesByAviary.set(id,new Map(body.sources.map(item=>[item.camera_id,item.source])));
      return {status:'ok'};
    } catch { return reply.code(500).send({error:'Não foi possível aplicar as imagens.'}); }
    finally {applying=false; if(runDir) await rm(runDir,{recursive:true,force:true});}
  });
  app.get('/bench/calibration', async () => {
    const plan = plans.get(1);
    if (!plan) return {cameras: []};
    return {length_m:plan.length_m, width_m:plan.width_m,
      cameras:plan.cameras.map(camera => ({camera_id:camera.camera_id,plane:camera.plane,
        largura_px:camera.largura_px,altura_px:camera.altura_px}))};
  });
  app.post('/bench/calibration', async (request, reply) => {
    try {
      const parsed = parseMapConfig(request.body), plan = parsed.get(1);
      if (parsed.size !== 1 || !plan || plan.cameras.length !== 2 ||
        plan.cameras.some((camera, index) => camera.camera_id !== index + 1 ||
          camera.calibracao_id !== 'duas-vistas-v1' || camera.largura_px !== 1280 ||
          camera.altura_px !== 1080)) return reply.code(422).send({error:'Calibração incompatível.'});
      plans.set(1, plan);
      return {status:'ok'};
    } catch { return reply.code(422).send({error:'Posicionamento inválido.'}); }
  });
  app.post('/bench/apply', async (request, reply) => {
    if (applying) return reply.code(409).send({error:'Já existe um processamento em andamento.'});
    const body = request.body as {configuration?:unknown; sources?:unknown};
    if (!body || !Array.isArray(body.sources) || body.sources.length !== 2 ||
        !body.sources.every(id => typeof id === 'string')) return reply.code(422).send({error:'Escolha uma imagem para cada câmera.'});
    const chosen = body.sources.map(id => sources.find(source => source.id === id));
    if (chosen.some(source => !source)) return reply.code(422).send({error:'Imagem não encontrada.'});
    const [first,second] = chosen as [typeof sources[number],typeof sources[number]];
    let plan;
    try {
      const parsed=parseMapConfig(body.configuration);
      plan=parsed.get(1);
      if (parsed.size!==1 || !plan || plan.cameras.length!==2 || plan.cameras.some((camera,index) =>
        camera.camera_id!==index+1 || camera.calibracao_id!=='duas-vistas-v1' ||
        camera.largura_px!==chosen[index]!.width || camera.altura_px!==chosen[index]!.height)) throw new Error('invalid');
    } catch { return reply.code(422).send({error:'Posicionamento ou dimensões inválidos.'}); }
    if (first.id === activeSources[0] && second.id === activeSources[1]) {
      plans.set(1,plan);
      return {status:'ok'};
    }
    applying=true;
    const runDir=await mkdtemp(join(workspace,'processamento-'));
    try {
      const worker=spawn(process.env.PYTHON ?? 'python3', [join(pythonRoot,'chicken_yolo/tests/two_independent_views_seed.py'),runDir], {
        env:{...process.env,PYTHONPATH:pythonRoot,RAIAR_SYNC_URL:url+'/ingest-analyses',RAIAR_SYNC_TOKEN:syncToken,
          TEST_CAMERA_1:first.path,TEST_CAMERA_2:second.path,TEST_CALIBRATION_ID:'duas-vistas-v1',
          YOLO_OFFLINE:'true',YOLO_AUTOINSTALL:'false',HF_HUB_OFFLINE:'1',MPLBACKEND:'Agg',OPENBLAS_NUM_THREADS:'2',OMP_NUM_THREADS:'2'},
        stdio:'inherit',
      });
      const result=await new Promise<number|null>((resolve,reject)=>{worker.once('error',reject); worker.once('exit',resolve);});
      if (result!==0) return reply.code(500).send({error:'Não foi possível analisar as imagens selecionadas.'});
      plans.set(1,plan);
      activeSources=[first.id,second.id];
      return {status:'ok'};
    } catch { return reply.code(500).send({error:'Não foi possível analisar as imagens selecionadas.'}); }
    finally {applying=false; await rm(runDir,{recursive:true,force:true});}
  });
  const url = await app.listen({host: '127.0.0.1', port: 0});
  const seed = spawn(process.env.PYTHON ?? 'python3', [join(pythonRoot, 'chicken_yolo/tests/two_views_seed.py'), workspace], {
    env: {...process.env, PYTHONPATH: pythonRoot, RAIAR_SYNC_URL: url + '/ingest-analyses', RAIAR_SYNC_TOKEN: syncToken, TEST_IMAGE: testImage,
      SEED_IMAGES_ONLY:fresh ? '0' : '1', YOLO_OFFLINE:'true', YOLO_AUTOINSTALL:'false', HF_HUB_OFFLINE:'1', MPLBACKEND:'Agg', OPENBLAS_NUM_THREADS:'2', OMP_NUM_THREADS:'2'},
    stdio: 'inherit',
  });
  const exit = await new Promise<number | null>((resolve, reject) => {
    seed.once('error', reject); seed.once('exit', resolve);
  });
  assert.equal(exit, 0, 'Falha no produtor da bancada');
  const get = async (at?: string) => {
    const result = await fetch(url + '/aviaries/1/spatial-map' + (at ? '?at=' + encodeURIComponent(at) : ''), {headers});
    assert.equal(result.status, 200);
    return result.json() as Promise<{captured_at:string; available_times:string[]; coverage:number[]; cells:(number|null)[]}>;
  };

  const latest = await get();
  if (fresh) {
    assert.equal(latest.cells.length, 48 * 27);
    assert.ok(latest.coverage.includes(2), 'As vistas devem ter uma região compartilhada.');
    assert.ok(latest.cells.some(value => value !== null && value > 0), 'O mapa precisa conter detecções.');
  }
  const details = await db.query("SELECT camera_id, visible_birds FROM public.analysis WHERE aviary_id=1 ORDER BY camera_id");
  const peak = Math.max(...latest.cells.filter((v): v is number => v !== null));
  const overlapCells = latest.coverage.filter(value => value === 2).length;
  console.log(JSON.stringify({result:'ok', cameras:details.rows, peak, overlap_cells:overlapCells,
    detected_cells: latest.cells.filter(value => value !== null && value > 0).length}));
  if (process.env.REPORT_PATH) await writeFile(process.env.REPORT_PATH, JSON.stringify({
    description:'Duas vistas derivadas do mesmo quadro, calibração e escala simuladas.',
    cameras:details.rows, peak, overlap_cells:overlapCells,
    detected_cells:latest.cells.filter(value => value !== null && value > 0).length,
    map:latest,
  }, null, 2));
  if (process.argv.includes('--serve')) {
    const frontend = join(root, 'src/frontend');
    const vite = spawn(process.execPath, [join(frontend, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', previewPort, '--strictPort'], {
      cwd: frontend, stdio: 'inherit',
      env: {...process.env, VITE_API_BASE_URL: '/api', VITE_BENCH_INDEPENDENT_VIEWS: '/api/bench/view', VITE_BENCH_CALIBRATION_ID: 'duas-vistas-v1', VITE_BENCH_REAL_FRAME: 'true', VITE_BENCH_MOCK_SOURCES:'true', RAIAR_BACKEND_URL: url, RAIAR_DEV_API_TOKEN: apiToken},
    });
    for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => vite.kill('SIGTERM'));
    const result = await new Promise<number | null>((resolve, reject) => {
      vite.once('error', reject); vite.once('exit', resolve);
    });
    if (result) throw new Error('A prévia de bancada encerrou com erro.');
  }
} finally {
  await app.close();
  await rm(workspace, {recursive: true, force: true});
}
