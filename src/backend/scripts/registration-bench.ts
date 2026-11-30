// Bancada local isolada, sem câmeras reais nem transmissão de imagens.
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {buildApp} from '../src/app.js';
import {migrate} from '../src/migrate.js';
import {apiToken,chain,syncToken,testDatabase} from '../tests/helpers.js';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const db=testDatabase();await migrate(db);
const app=buildApp({db,apiToken,syncToken});
try {
  await chain(app);
  const nodeToken=randomBytes(32).toString('hex');
  const url=await app.listen({host:'127.0.0.1',port:0});
  const provision=spawn(process.env.PYTHON ?? 'python3',['-m','chicken_yolo.provision_node','--url',url,'--raspberry-id','1'],{
    env:{...process.env,PYTHONPATH:join(root,'src'),RAIAR_NODE_TOKEN:nodeToken,RAIAR_API_TOKEN:apiToken},stdio:'inherit'});
  const provisionResult=await new Promise<number|null>((resolve,reject)=>{provision.once('error',reject);provision.once('exit',resolve);});
  assert.equal(provisionResult,0,'Provisionamento de bancada falhou.');
  const child=spawn(process.env.PYTHON ?? 'python3',[join(root,'src/chicken_yolo/tests/registration_bench.py')],{
    env:{...process.env,PYTHONPATH:join(root,'src'),BENCH_URL:url,BENCH_NODE_TOKEN:nodeToken,BENCH_ADMIN_TOKEN:apiToken,BENCH_SYNC_TOKEN:syncToken},stdio:'inherit'});
  const result=await new Promise<number|null>((resolve,reject)=>{child.once('error',reject);child.once('exit',resolve);});
  assert.equal(result,0,'Bancada do registro falhou.');
} finally {await app.close();}
