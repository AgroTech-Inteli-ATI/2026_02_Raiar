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
    const reopened=buildApp({db,apiToken,syncToken});
    const map=(await reopened.inject({url:'/aviaries/1/spatial-map',headers})).json();
    assert.equal(map.length_m,100);
    assert.equal(map.cameras[0].status,'missing');
    const old=(await reopened.inject({url:'/aviaries/1/spatial-map?at=2020-01-01T00%3A00%3A00Z',headers})).json();
    assert.equal(old.length_m,null);
  } finally {await app.close();}
});
