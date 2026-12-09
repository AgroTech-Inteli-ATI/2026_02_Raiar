import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildApp} from '../src/app.js';
import {migrate} from '../src/migrate.js';
import {apiToken,chain,headers,syncToken,testDatabase} from './helpers.js';

test('salva a área por aviário e rejeita câmeras de outro aviário', async () => {
  const db=testDatabase(); await migrate(db);
  const app=buildApp({db,apiToken,syncToken,verifyUser:async()=>({subject:'operador',role:'operador'})});
  try {
    await chain(app);
    const input={aviary_id:1,length_m:100,width_m:56.25,columns:100,rows:56,window_seconds:15,
      area:[[10,50],[90,50],[90,5],[10,5]],
      cameras:[{camera_id:1,calibracao_id:'v1',largura_px:100,altura_px:100,
        image:[[0,0],[100,0],[100,100],[0,100]],plane:[[0,56.25],[100,56.25],[100,0],[0,0]]}]};
    const url='/aviaries/1/map-configuration';
    assert.equal((await app.inject({method:'PUT',url,payload:input})).statusCode,401);
    assert.equal((await app.inject({method:'PUT',url,headers:{authorization:'Bearer operador'},payload:input})).statusCode,403);
    assert.equal((await app.inject({method:'PUT',url,headers,payload:{...input,cameras:[{...input.cameras[0],camera_id:999}]}})).statusCode,422);
    assert.equal((await app.inject({method:'PUT',url,headers,payload:{...input,area:[[10,50],[110,50],[110,5],[10,5]]}})).statusCode,422);
    assert.equal((await app.inject({method:'PUT',url,headers,payload:input})).statusCode,200);
    assert.deepEqual((await app.inject({url,headers})).json(),input);
    await db.query("UPDATE public.aviary_map_config SET updated_at='2026-11-12T13:00:03Z' WHERE aviary_id=1");
    const moved={...input,layout:{x:250,y:-120,width:100,height:100}};
    assert.equal((await app.inject({method:'PUT',url,headers,payload:moved})).statusCode,200);
    assert.equal(new Date(String((await db.query('SELECT updated_at FROM public.aviary_map_config WHERE aviary_id=1')).rows[0].updated_at)).toISOString(),'2026-11-12T13:00:03.000Z');
    const changed={...moved,cameras:[{...moved.cameras[0],plane:[[1,56.25],[99,56.25],[99,0],[1,0]]}]};
    assert.equal((await app.inject({method:'PUT',url,headers,payload:changed})).statusCode,200);
    assert.ok(new Date(String((await db.query('SELECT updated_at FROM public.aviary_map_config WHERE aviary_id=1')).rows[0].updated_at)).getTime()>Date.parse('2026-11-12T13:00:03Z'));
    const reopened=buildApp({db,apiToken,syncToken});
    const map=(await reopened.inject({url:'/aviaries/1/spatial-map',headers})).json();
    assert.equal(map.length_m,100);
    assert.equal(map.cameras[0].status,'missing');
    const old=(await reopened.inject({url:'/aviaries/1/spatial-map?at=2020-01-01T00%3A00%3A00Z',headers})).json();
    assert.equal(old.length_m,null);
  } finally {await app.close();}
});
