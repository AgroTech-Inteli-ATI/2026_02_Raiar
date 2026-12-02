import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {analysis, apiToken, chain, headers, syncHeaders, syncToken, testDatabase} from './helpers.js';
import {buildApp} from '../src/app.js';
import {migrate} from '../src/migrate.js';
import {parseMapConfig} from '../src/spatialConfig.js';

const source = {largura_px: 100, altura_px: 100, calibracao_id: 'bancada-v1'};
const cam = (id: number, start: number) => ({...source, camera_id: id,
  image: [[0,0],[100,0],[100,100],[0,100]], plane: [[start,2],[start + 2,2],[start + 2,0],[start,0]]});
const plan = {aviary_id: 1, length_m: 4, width_m: 2, rows: 2, columns: 4, window_seconds: 10,
  cameras: [cam(1,0), cam(2,1)]};

function capture(camera: number, instant: string, points: number[][]) {
  return {...analysis(randomUUID(), String(camera)), capturado_em: instant, quantidade_aves_visiveis: points.length,
    total_atribuido_quadro: 0, quantidade_sem_nivel: points.length,
    contagens_por_nivel: {}, percentuais_por_nivel: {}, espacial: {...source, pontos: points}};
}

test('valida área medida, sequência convexa, versão única e dimensão da imagem', () => {
  assert.throws(() => parseMapConfig({aviaries:[{...plan, cameras:[cam(1,0),cam(1,1)]}]}));
  assert.throws(() => parseMapConfig({aviaries:[{...plan,width_m:1}]}));
  assert.throws(() => parseMapConfig({aviaries:[{...plan,cameras:[{...cam(1,0),image:[[0,0],[100,100],[100,0],[0,100]]}]}]}));
});

test('não projeta captura anterior à alteração do mapa quando outra câmera tem captura posterior', async () => {
  const db=testDatabase(); await migrate(db);
  const app=buildApp({db,apiToken,syncToken});
  try {
    await chain(app);
    await app.inject({method:'POST',url:'/cameras',headers,payload:{name:'Sul',raspberry_id:1,aviary_id:1}});
    assert.equal((await app.inject({method:'PUT',url:'/aviaries/1/map-configuration',headers,payload:plan})).statusCode,200);
    await db.query("UPDATE public.aviary_map_config SET updated_at='2026-11-12T13:00:03.000500Z' WHERE aviary_id=1");
    const before=capture(1,'2026-11-12T13:00:03.000499Z',[[25,25]]);
    const after=capture(2,'2026-11-12T13:00:05Z',[[25,25]]);
    const sent=await app.inject({method:'POST',url:'/ingest-analyses',headers:syncHeaders,payload:{schema_version:1,analyses:[before,after]}});
    assert.deepEqual(sent.json().accepted_analysis_ids,[before.analise_id,after.analise_id]);
    const map=(await app.inject({url:'/aviaries/1/spatial-map',headers})).json();
    assert.deepEqual(map.cameras.map((camera:{status:string})=>camera.status),['uncalibrated','observed']);
    assert.deepEqual(map.coverage,[0,1,1,0,0,1,1,0]);
    await db.query("UPDATE public.aviary_map_config SET updated_at='2026-11-12T13:00:02Z' WHERE aviary_id=1");
    const visualOnly={...plan,layout:{x:250,y:-30,width:100,height:100},uncalibrated_cameras:[2]};
    assert.equal((await app.inject({method:'PUT',url:'/aviaries/1/map-configuration',headers,payload:visualOnly})).statusCode,200);
    const uncalibrated=(await app.inject({url:'/aviaries/1/spatial-map',headers})).json();
    assert.deepEqual(uncalibrated.cameras.map((camera:{status:string})=>camera.status),['observed','uncalibrated']);
    assert.deepEqual(uncalibrated.coverage,[1,1,0,0,1,1,0,0]);
  } finally {await app.close();}
});

test('ingere, persiste e consulta posições em metros entre câmeras; históricos, áreas vazias e sem cobertura', async () => {
  const db = testDatabase();
  await migrate(db);
  const app = buildApp({db,apiToken,syncToken,mapPlans:parseMapConfig({aviaries:[plan]})});
  try {
    await chain(app);
    const newCamera = await app.inject({method:'POST', url:'/cameras',headers,
      payload:{name:'Sul',raspberry_id:1,aviary_id:1}});
    assert.equal(newCamera.statusCode,201);
    const send = async (analyses: unknown[]) => (await app.inject({method:'POST', url:'/ingest-analyses',headers:syncHeaders,
      payload:{schema_version:1,analyses}})).json();
    const url='/aviaries/1/spatial-map';
    const get = async (at?:string) => (await app.inject({method:'GET',url:at?`${url}?at=${encodeURIComponent(at)}`:url,headers})).json();
    assert.equal((await app.inject({url})).statusCode,401);
    assert.equal((await app.inject({url,headers:syncHeaders})).statusCode,401);
    assert.equal((await app.inject({url:'/aviaries/999/spatial-map',headers})).statusCode,404);
    assert.equal((await app.inject({url:`${url}?at=hoje`,headers})).statusCode,422);
    const empty = await get();
    assert.equal(empty.captured_at,null);
    assert.deepEqual(empty.cells,Array(8).fill(null));
    assert.deepEqual(empty.cameras.map((c: {status:string}) => c.status),['missing','missing']);
    const earlier='2026-11-12T13:00:00.123456Z',later='2026-11-12T13:00:05.123456Z';
    const a=capture(1,earlier,[[25,25],[25,25],[75,25]]), b=capture(2,later,[[25,25],[25,25],[75,75]]);
    const invalid={...capture(1,later,[[125,25]])};
    const result=await send([a,b,invalid]);
    assert.deepEqual(result.accepted_analysis_ids,[a.analise_id,b.analise_id]);
    assert.equal(result.rejected[0].id,invalid.analise_id);
    assert.deepEqual((await send([a])).accepted_analysis_ids,[a.analise_id]);
    assert.deepEqual((await db.query('SELECT payload->\'espacial\' AS spatial FROM public.analysis WHERE id=$1',[a.analise_id])).rows[0].spatial,a.espacial);
    const latest=await get();
    // Centro da célula em sobreposição recebe as posições da câmera 1. A extremidade direita não é observada.
    assert.deepEqual(latest.cells,[1,.5,0,null,0,0,.5,null]);
    assert.deepEqual(latest.coverage,[1,2,1,0,1,2,1,0]);
    assert.equal(latest.available_times.length,2);
    assert.deepEqual((await get(latest.available_times[0])).cells,latest.cells);
    const historical=await get(latest.available_times[1]);
    assert.deepEqual(historical.cells,[1,.5,null,null,0,0,null,null]);
    const noFrames=await get('2026-11-12T13:01:00Z');
    assert.deepEqual(noFrames.coverage,Array(8).fill(0));
    const goodZero=capture(2,'2026-11-12T13:00:20Z',[]);
    const oldVersion=capture(1,'2026-11-12T13:00:21Z',[[50,50]]);
    oldVersion.espacial.calibracao_id='outra-versao';
    assert.deepEqual((await send([goodZero,oldVersion])).accepted_analysis_ids,[goodZero.analise_id,oldVersion.analise_id]);
    const fallback=await get();
    assert.deepEqual(fallback.cells,[null,0,0,null,null,0,0,null]);
    assert.equal(fallback.cameras[0].status,'uncalibrated');
    const legacy={...analysis(randomUUID(),'2'),capturado_em:'2026-11-12T13:00:35Z'};
    await send([legacy]);
    assert.equal((await get()).cameras[1].status,'uncalibrated');
    const failed={...legacy,analise_id:randomUUID(),capturado_em:'2026-11-12T13:00:36Z', status:'imagem_inadequada',motivo_status:'sem nitidez',
      quantidade_aves_visiveis:null,total_atribuido_quadro:null,quantidade_sem_nivel:null,contagens_por_nivel:{},percentuais_por_nivel:{}};
    assert.deepEqual((await send([failed])).accepted_analysis_ids,[failed.analise_id]);
    assert.equal((await get()).cameras[1].status,'invalid');
    // Duas análises do mesmo quadro: use a última processada, ainda que seu UUID seja menor.
    const retried = capture(1, '2026-11-12T13:01:00Z', [[25,25]]);
    const firstTry = {...retried, analise_id:'ffffffff-ffff-4fff-afff-ffffffffffff', processado_em:'2026-11-12T13:01:02Z'};
    const finalTry = {...capture(1,retried.capturado_em,[]), analise_id:'00000001-1111-4111-a111-111111111111', processado_em:'2026-11-12T13:01:03Z'};
    await send([firstTry,finalTry]);
    assert.deepEqual((await get()).cells, [0,0,null,null,0,0,null,null]);
  } finally {await app.close();}
});
