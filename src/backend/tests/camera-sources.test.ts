import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildApp} from '../src/app.js';
import {migrate} from '../src/migrate.js';
import {analysis,apiToken,chain,headers,syncHeaders,syncToken,testDatabase} from './helpers.js';
import {randomUUID} from 'node:crypto';

test('aceita análise capturada antes da retirada, mas rejeita captura no intervalo inativo',async()=>{
  const db=testDatabase();await migrate(db);
  const app=buildApp({db,apiToken,syncToken});
  try {
    await chain(app);
    const source=(await app.inject({method:'POST',url:'/camera-sources',headers,payload:{raspberry_id:1,source_key:'dvr:historico',label:'Canal'}})).json();
    const camera=(await app.inject({method:'POST',url:`/camera-sources/${source.id}/associate`,headers,payload:{aviary_id:1}})).json().camera;
    await db.query("UPDATE backend_internal.camera_activation_period SET started_at=clock_timestamp()-interval '2 minutes' WHERE camera_id=$1",[camera.id]);
    const captured=new Date(Date.now()-1000).toISOString();
    assert.equal((await app.inject({method:'POST',url:`/cameras/${camera.id}/unassign`,headers})).statusCode,200);
    const retired=(await db.query('SELECT ended_at AS t FROM backend_internal.camera_activation_period WHERE camera_id=$1',[camera.id])).rows[0].t;
    const pending={...analysis(randomUUID(),String(camera.id)),capturado_em:captured};
    const after={...analysis(randomUUID(),String(camera.id)),capturado_em:new Date(new Date(String(retired)).getTime()+1000).toISOString()};
    const send=async(item:unknown)=>(await app.inject({method:'POST',url:'/ingest-analyses',headers:syncHeaders,payload:{schema_version:1,analyses:[item]}})).json();
    assert.deepEqual((await send(pending)).accepted_analysis_ids,[pending.analise_id]);
    assert.equal((await db.query('SELECT camera_activation_status FROM public.analysis WHERE id=$1',[pending.analise_id])).rows[0].camera_activation_status,'matched');
    assert.equal((await send(after)).rejected[0].reason,'camera_inativa');
    assert.equal((await app.inject({method:'POST',url:`/cameras/${camera.id}/restore`,headers,payload:{source_id:source.id}})).statusCode,200);
    await db.query("UPDATE backend_internal.camera_activation_period SET started_at=$2::timestamptz + interval '1 second' WHERE camera_id=$1 AND ended_at IS NULL",[camera.id,after.capturado_em]);
    assert.equal((await send(after)).rejected[0].reason,'camera_inativa');
  } finally {await app.close();}
});

test('preserva captura anterior à migração sem afirmar que o início da atividade é conhecido',async()=>{
  const db=testDatabase();await migrate(db);
  const app=buildApp({db,apiToken,syncToken});
  try {
    await chain(app);
    await db.query("UPDATE backend_internal.camera_activation_period SET origin='migration_snapshot' WHERE camera_id=1");
    assert.equal((await app.inject({method:'POST',url:'/cameras/1/unassign',headers})).statusCode,200);
    const item=analysis(randomUUID(),'1');
    const response=(await app.inject({method:'POST',url:'/ingest-analyses',headers:syncHeaders,payload:{schema_version:1,analyses:[item]}})).json();
    assert.deepEqual(response.accepted_analysis_ids,[item.analise_id]);
    assert.equal((await db.query('SELECT camera_activation_status FROM public.analysis WHERE id=$1',[item.analise_id])).rows[0].camera_activation_status,'legacy_unverified');
  } finally {await app.close();}
});

test('retira e restaura câmera e aviário legados sem fonte e preserva histórico',async()=>{
  const db=testDatabase();await migrate(db);
  const app=buildApp({db,apiToken,syncToken});
  try {
    await chain(app);
    const stored={...analysis(randomUUID(),'1')};
    assert.deepEqual((await app.inject({method:'POST',url:'/ingest-analyses',headers:syncHeaders,payload:{schema_version:1,analyses:[stored]}})).json().accepted_analysis_ids,[stored.analise_id]);
    const removed=await app.inject({method:'POST',url:'/cameras/1/unassign',headers});
    assert.equal(removed.statusCode,200);assert.equal(removed.json().source,null);
    assert.equal((await app.inject({method:'POST',url:'/cameras/1/restore',headers,payload:{source_id:null}})).statusCode,200);
    assert.equal((await app.inject({method:'POST',url:'/aviaries/1/map-visibility',headers,payload:{visible:false}})).statusCode,200);
    assert.equal((await app.inject({method:'POST',url:'/aviaries/1/map-visibility',headers,payload:{visible:true}})).statusCode,200);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM public.analysis WHERE id=$1',[stored.analise_id])).rows[0].n,1);
    assert.equal((await db.query('SELECT active FROM public.camera WHERE id=1')).rows[0].active,true);
  } finally {await app.close();}
});

test('edita fonte disponível e preserva dados no registro, posicionamento e remoção',async()=>{
  const db=testDatabase();await migrate(db);
  const app=buildApp({db,apiToken,syncToken,verifyUser:async token=>token==='operador' ? {subject:'op',role:'operador'} : null});
  try {
    await chain(app);
    const registration={raspberry_id:1,source_key:'dvr:canal-8',label:'Canal 8'};
    const source=(await app.inject({method:'POST',url:'/camera-sources',headers,payload:registration})).json();
    const path=`/camera-sources/${source.id}`;
    assert.equal((await app.inject({method:'PATCH',url:path,headers:{authorization:'Bearer operador'},payload:{name:'Entrada'}})).statusCode,403);
    assert.equal((await app.inject({method:'PATCH',url:path,headers,payload:{name:'  '}})).statusCode,422);
    assert.equal((await app.inject({method:'PATCH',url:path,headers,payload:{name:'Entrada'}})).statusCode,200);
    assert.equal((await app.inject({method:'PATCH',url:path,headers,payload:{model:'Modelo A'}})).statusCode,200);
    await app.inject({method:'POST',url:'/camera-sources',headers,payload:{...registration,label:'Nome informado pelo dispositivo'}});
    const saved=(await app.inject({url:'/camera-sources',headers})).json().data.find((item:{id:number})=>item.id===source.id);
    assert.equal(saved.label,'Entrada');assert.equal(saved.model,'Modelo A');
    const camera=(await app.inject({method:'POST',url:`${path}/associate`,headers,payload:{aviary_id:1}})).json().camera;
    assert.equal(camera.name,'Entrada');assert.equal(camera.model,'Modelo A');
    assert.equal((await app.inject({method:'PATCH',url:path,headers,payload:{name:'Mudança tardia'}})).statusCode,409);
    await app.inject({method:'PATCH',url:`/cameras/${camera.id}`,headers,payload:{name:'Galpão',model:'Modelo B'}});
    assert.equal((await app.inject({method:'POST',url:`/cameras/${camera.id}/unassign`,headers})).statusCode,200);
    const detached=(await app.inject({url:'/camera-sources',headers})).json().data.find((item:{id:number})=>item.id===source.id);
    assert.equal(detached.label,'Galpão');assert.equal(detached.model,'Modelo B');
    await app.inject({method:'PATCH',url:path,headers,payload:{name:'Lateral'}});
    assert.equal((await app.inject({method:'POST',url:`/cameras/${camera.id}/restore`,headers,payload:{source_id:source.id}})).statusCode,200);
    const restored=(await app.inject({url:'/camera-status',headers})).json().data.find((item:{id:number})=>item.id===camera.id);
    assert.equal(restored.name,'Lateral');assert.equal(restored.model,'Modelo B');
  } finally {await app.close();}
});

test('registra uma fonte identificada e a associa uma única vez ao aviário',async()=>{
  const db=testDatabase();await migrate(db);
  const app=buildApp({db,apiToken,syncToken,verifyUser:async token=>token==='operador' ? {subject:'operador',role:'operador'} : null});
  try {
    await chain(app);
    const source={raspberry_id:1,source_key:'dvr-1:canal-4',label:'Canal 4'};
    assert.equal((await app.inject({method:'POST',url:'/camera-sources',payload:source})).statusCode,401);
    assert.equal((await app.inject({method:'POST',url:'/camera-sources',headers:{authorization:'Bearer operador'},payload:source})).statusCode,403);
    assert.equal((await app.inject({method:'POST',url:'/camera-sources',headers,payload:{...source,source_key:'rtsp://user:password@host'}})).statusCode,422);
    assert.equal((await app.inject({method:'POST',url:'/camera-sources',headers,payload:{...source,source_key:'rtsp://host/camera'}})).statusCode,422);
    const first=await app.inject({method:'POST',url:'/camera-sources',headers,payload:source});
    assert.equal(first.statusCode,200);
    const repeated=await app.inject({method:'POST',url:'/camera-sources',headers,payload:source});
    assert.equal(repeated.json().id,first.json().id);
    assert.deepEqual((await app.inject({url:'/camera-sources',headers})).json().data.map((row:{id:number})=>row.id),[first.json().id]);
    const url=`/camera-sources/${first.json().id}/associate`;
    await db.query("UPDATE public.camera_source SET last_seen=now()-interval '3 minutes' WHERE id=$1",[first.json().id]);
    assert.equal((await app.inject({url:'/camera-sources',headers})).json().data.length,0);
    assert.equal((await app.inject({method:'POST',url,headers,payload:{aviary_id:1}})).statusCode,409);
    await app.inject({method:'POST',url:'/camera-sources',headers,payload:source});
    assert.equal((await app.inject({method:'POST',url,headers,payload:{aviary_id:999}})).statusCode,404);
    const associated=await app.inject({method:'POST',url,headers,payload:{aviary_id:1}});
    assert.equal(associated.statusCode,201);
    assert.equal(associated.json().camera.name,'Canal 4');
    assert.equal(associated.json().camera.aviary_id,1);
    assert.equal((await app.inject({method:'POST',url,headers,payload:{aviary_id:1}})).statusCode,409);
    assert.equal((await app.inject({url:'/camera-sources',headers})).json().data.length,0);
    const cameraId=associated.json().camera.id;
    const plan={aviary_id:1,length_m:100,width_m:56.25,columns:10,rows:6,window_seconds:15,cameras:[{
      camera_id:cameraId,calibracao_id:'v1',largura_px:100,altura_px:100,
      image:[[0,0],[100,0],[100,100],[0,100]],plane:[[0,56.25],[100,56.25],[100,0],[0,0]]}]};
    assert.equal((await app.inject({method:'PUT',url:'/aviaries/1/map-configuration',headers,payload:plan})).statusCode,200);
    const removeUrl=`/cameras/${cameraId}/unassign`;
    assert.equal((await app.inject({method:'POST',url:removeUrl,headers:{authorization:'Bearer operador'}})).statusCode,403);
    assert.equal((await app.inject({method:'POST',url:removeUrl,headers})).statusCode,200);
    assert.equal((await app.inject({url:'/aviaries/1/map-configuration',headers})).json().cameras.length,0);
    assert.deepEqual((await app.inject({url:'/camera-sources',headers})).json().data.map((row:{id:number})=>row.id),[first.json().id]);
    assert.equal((await db.query('SELECT active FROM public.camera WHERE id=$1',[cameraId])).rows[0].active,false);
    assert.equal((await app.inject({method:'POST',url,headers,payload:{aviary_id:1}})).statusCode,201);
  } finally {await app.close();}
});

test('restaura a mesma câmera e o aviário sem perder configurações nem sobrescrever fontes ocupadas',async()=>{
  const db=testDatabase();await migrate(db);
  const app=buildApp({db,apiToken,syncToken});
  try {
    await chain(app);
    const aviary=(await app.inject({method:'POST',url:'/aviaries',headers,payload:{name:'Segundo',number:2,type:'normal'}})).json();
    const source=(await app.inject({method:'POST',url:'/camera-sources',headers,payload:{raspberry_id:1,source_key:'dvr-1:canal-7',label:'Canal 7'}})).json();
    const created=await app.inject({method:'POST',url:`/camera-sources/${source.id}/associate`,headers,payload:{aviary_id:aviary.id}});
    const id=created.json().camera.id;
    const plan={aviary_id:aviary.id,length_m:100,width_m:56.25,columns:10,rows:6,window_seconds:15,cameras:[{
      camera_id:id,calibracao_id:'v1',largura_px:100,altura_px:100,image:[[0,0],[100,0],[100,100],[0,100]],plane:[[0,56.25],[100,56.25],[100,0],[0,0]]}]};
    assert.equal((await app.inject({method:'PUT',url:`/aviaries/${aviary.id}/map-configuration`,headers,payload:plan})).statusCode,200);
    assert.equal((await app.inject({method:'POST',url:`/cameras/${id}/unassign`,headers})).statusCode,200);
    assert.equal((await app.inject({method:'POST',url:`/cameras/${id}/restore`,headers,payload:{source_id:source.id}})).statusCode,200);
    assert.equal((await app.inject({url:`/aviaries/${aviary.id}/map-configuration`,headers})).json().cameras[0].camera_id,id);
    const visibility=`/aviaries/${aviary.id}/map-visibility`;
    assert.equal((await app.inject({method:'POST',url:visibility,headers,payload:{visible:false}})).statusCode,200);
    assert.equal((await app.inject({url:'/aviaries?map_hidden=false',headers})).json().data.some((a:{id:number})=>a.id===aviary.id),false);
    assert.equal((await app.inject({method:'POST',url:`/camera-sources/${source.id}/associate`,headers,payload:{aviary_id:1}})).statusCode,201);
    assert.equal((await app.inject({method:'POST',url:visibility,headers,payload:{visible:true}})).statusCode,409);
    assert.equal((await db.query('SELECT map_hidden FROM public.aviary WHERE id=$1',[aviary.id])).rows[0].map_hidden,true);
    const assigned=(await db.query('SELECT camera_id FROM public.camera_source WHERE id=$1',[source.id])).rows[0].camera_id;
    assert.equal((await app.inject({method:'POST',url:`/cameras/${assigned}/unassign`,headers})).statusCode,200);
    assert.equal((await app.inject({method:'POST',url:visibility,headers,payload:{visible:true}})).statusCode,200);
    assert.equal((await db.query('SELECT camera_id FROM public.camera_source WHERE id=$1',[source.id])).rows[0].camera_id,id);
    assert.equal((await db.query('SELECT active FROM public.camera WHERE id=$1',[id])).rows[0].active,true);
  } finally {await app.close();}
});

test('a mesma fonte ao reconectar preserva nome, modelo, câmera e posição no mapa',async()=>{
  const db=testDatabase();await migrate(db);
  const app=buildApp({db,apiToken,syncToken});
  try {
    await chain(app);
    const registration={raspberry_id:1,source_key:'dvr-a:canal-9',label:'Canal 9'};
    const source=(await app.inject({method:'POST',url:'/camera-sources',headers,payload:registration})).json();
    const camera=(await app.inject({method:'POST',url:`/camera-sources/${source.id}/associate`,headers,payload:{aviary_id:1}})).json().camera;
    assert.equal((await app.inject({method:'PATCH',url:`/cameras/${camera.id}`,headers,payload:{name:'Entrada',model:'Modelo A'}})).statusCode,200);
    const plan={aviary_id:1,length_m:100,width_m:56.25,columns:10,rows:6,window_seconds:15,cameras:[{
      camera_id:camera.id,calibracao_id:'v1',largura_px:100,altura_px:100,image:[[0,0],[100,0],[100,100],[0,100]],plane:[[0,56.25],[100,56.25],[100,0],[0,0]]}]};
    assert.equal((await app.inject({method:'PUT',url:'/aviaries/1/map-configuration',headers,payload:plan})).statusCode,200);
    const status=async()=>(await app.inject({url:'/camera-status',headers})).json().data.find((item:{id:number})=>item.id===camera.id);
    assert.equal((await status()).source_status,'available');
    assert.equal((await app.inject({method:'POST',url:'/camera-sources',headers,payload:{...registration,available:false}})).statusCode,200);
    assert.equal((await status()).source_status,'offline');
    await db.query("UPDATE public.camera_source SET last_seen=now()-interval '3 minutes',available=true WHERE id=$1",[source.id]);
    assert.equal((await status()).source_status,'offline');
    const reconnected=(await app.inject({method:'POST',url:'/camera-sources',headers,payload:{...registration,label:'Novo nome da fonte'}})).json();
    assert.equal(reconnected.id,source.id);
    const restored=await status();
    assert.equal(restored.source_status,'available');assert.equal(restored.id,camera.id);assert.equal(restored.source_id,source.id);
    assert.equal(restored.name,'Entrada');assert.equal(restored.model,'Modelo A');
    assert.deepEqual((await app.inject({url:'/aviaries/1/map-configuration',headers})).json().cameras,plan.cameras);
  } finally {await app.close();}
});

test('cada Raspberry registra apenas suas fontes com credencial própria e mantém a associação',async()=>{
  const db=testDatabase();await migrate(db);
  const app=buildApp({db,apiToken,syncToken,verifyUser:async token=>token==='operador' ? {subject:'op',role:'operador'} : null});
  const token='n'.repeat(48),nodeHeaders={authorization:`Bearer ${token}`};
  try {
    await chain(app);
    const device2=(await app.inject({method:'POST',url:'/raspberries',headers,payload:{name:'Segundo',hostname:'node-2'}})).json();
    const provision='/raspberries/1/registration-token';
    assert.equal((await app.inject({method:'POST',url:provision,headers:{authorization:'Bearer operador'},payload:{token}})).statusCode,403);
    assert.equal((await app.inject({method:'POST',url:provision,headers,payload:{token:apiToken}})).statusCode,422);
    const registered=await app.inject({method:'POST',url:provision,headers,payload:{token}});
    assert.equal(registered.statusCode,204);assert.equal(registered.body,'');
    assert.equal((await app.inject({method:'POST',url:`/raspberries/${device2.id}/registration-token`,headers,payload:{token}})).statusCode,409);
    assert.equal((await db.query('SELECT token_hash FROM backend_internal.raspberry_registration_token WHERE raspberry_id=1')).rows[0].token_hash===token,false);
    const url='/node/camera-sources', payload={source_key:'canal-4',label:'Canal 4',available:true};
    assert.equal((await app.inject({url:'/camera-status',headers:nodeHeaders})).statusCode,401);
    assert.equal((await app.inject({method:'POST',url:'/ingest-analyses',headers:nodeHeaders,payload:{}})).statusCode,401);
    assert.equal((await app.inject({method:'POST',url,headers,payload})).statusCode,401);
    assert.equal((await app.inject({method:'POST',url,headers:{authorization:`Bearer ${syncToken}`},payload})).statusCode,401);
    assert.equal((await app.inject({method:'POST',url,headers:nodeHeaders,payload:{...payload,raspberry_id:device2.id}})).statusCode,422);
    assert.equal((await app.inject({method:'POST',url,headers:nodeHeaders,payload:{...payload,source_key:'rtsp://u:p@dvr/canal'}})).statusCode,422);
    const first=(await app.inject({method:'POST',url,headers:nodeHeaders,payload})).json();
    assert.equal(first.camera_id,null);
    const sourceStatus=async()=>(await app.inject({url:'/camera-sources?include_offline=true',headers})).json().data.find((item:{id:number})=>item.id===first.source_id);
    assert.equal((await sourceStatus()).health_status,'healthy');
    await app.inject({method:'POST',url,headers:nodeHeaders,payload:{...payload,available:false}});
    assert.equal((await sourceStatus()).health_status,'no_frames');
    assert.equal((await app.inject({url:'/camera-sources',headers})).json().data.some((item:{id:number})=>item.id===first.source_id),false);
    await db.query("UPDATE public.camera_source SET last_seen=now()-interval '3 minutes' WHERE id=$1",[first.source_id]);
    assert.equal((await sourceStatus()).health_status,'node_unreachable');
    await app.inject({method:'POST',url,headers:nodeHeaders,payload});
    const camera=(await app.inject({method:'POST',url:`/camera-sources/${first.source_id}/associate`,headers,payload:{aviary_id:1}})).json().camera;
    await app.inject({method:'PATCH',url:`/cameras/${camera.id}`,headers,payload:{name:'Entrada'}});
    const down=(await app.inject({method:'POST',url,headers:nodeHeaders,payload:{...payload,available:false}})).json();
    assert.equal(down.source_id,first.source_id);assert.equal(down.camera_id,camera.id);
    const cameraHealth=async()=>(await app.inject({url:'/camera-status',headers})).json().data.find((item:{id:number})=>item.id===camera.id).health_status;
    assert.equal(await cameraHealth(),'no_frames');
    await db.query("UPDATE public.camera_source SET last_seen=now()-interval '3 minutes' WHERE id=$1",[first.source_id]);
    assert.equal(await cameraHealth(),'node_unreachable');
    const restored=(await app.inject({method:'POST',url,headers:nodeHeaders,payload})).json();
    assert.equal(restored.source_id,first.source_id);assert.equal(restored.camera_id,camera.id);
    assert.equal(await cameraHealth(),'healthy');
    assert.equal((await app.inject({url:'/camera-status',headers})).json().data.find((row:{id:number})=>row.id===camera.id).name,'Entrada');
    const token2='z'.repeat(48);
    assert.equal((await app.inject({method:'POST',url:provision,headers,payload:{token:token2}})).statusCode,204);
    assert.equal((await app.inject({method:'POST',url,headers:nodeHeaders,payload})).statusCode,401);
    assert.equal((await app.inject({method:'POST',url,headers:{authorization:`Bearer ${token2}`},payload})).statusCode,200);
  } finally {await app.close();}
});
