// Bancada descartável: a aplicação HTTP, a fila SQLite e as migrações são as do produto.
// Só as caixas do detector, a calibração e o cadastro do aviário são sintéticos.
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {buildApp} from '../src/app.js';
import {migrate} from '../src/migrate.js';
import {loadMapConfig} from '../src/spatialConfig.js';
import {testDatabase} from '../tests/helpers.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const pythonRoot = join(root, 'src');
const fixture = join(root, 'src/backend/tests/fixtures/mapa-bancada.json');
const db = testDatabase();
const apiToken = randomBytes(32).toString('hex');
const syncToken = randomBytes(32).toString('hex');
const app = buildApp({db, apiToken, syncToken, mapPlans: loadMapConfig(fixture)});
const workspace = await mkdtemp(join(tmpdir(), 'raiar-mapa-'));
const headers = {Authorization: `Bearer ${apiToken}`};

try {
  await migrate(db);
  await db.query(`INSERT INTO public.raspberry (name,hostname) VALUES ('Nó de bancada','bancada');
    INSERT INTO public.aviary (name,number,type) VALUES ('Bancada local · dados sintéticos',1,'rearing');
    INSERT INTO public.camera (name,raspberry_id,aviary_id) VALUES ('C1 · bancada',1,1),('C2 · bancada',1,1);`);
  const url = await app.listen({host: '127.0.0.1', port: 0});
  const seed = spawn(process.env.PYTHON ?? 'python3', [join(pythonRoot, 'chicken_yolo/tests/spatial_bench_seed.py'), workspace], {
    env: {...process.env, PYTHONPATH: pythonRoot, RAIAR_SYNC_URL: url + '/ingest-analyses', RAIAR_SYNC_TOKEN: syncToken},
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
  assert.equal(Date.parse(latest.captured_at), Date.parse('2026-01-15T10:02:00Z'));
  assert.equal(latest.available_times.length, 3);
  assert.equal(latest.cells.length, 24 * 12);
  assert.ok(latest.coverage.includes(2));
  // A célula quente tem três âncoras da C1. A C2 também as vê, mas não as duplica.
  const index = (x: number, y: number) => (11 - y) * 24 + x;
  assert.equal(latest.coverage[index(10,3)], 2);
  assert.equal(latest.cells[index(10,3)], 1);
  assert.equal(latest.cells[index(11,3)], 2 / 3);
  assert.equal(latest.cells[index(19,8)], 1 / 3);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM public.analysis')).rows[0].n, 5);
  const empty = await get('2026-01-15T10:01:00Z');
  assert.equal(empty.coverage.filter(v => v === 1).length, 16 * 12);
  assert.equal(empty.cells.filter(v => v === 0).length, 16 * 12);
  assert.equal(empty.cells.filter(v => v === null).length, 8 * 12);
  console.log('Bancada validada: 3 horários, sobreposição, zero observado e área sem captura.');
  if (process.argv.includes('--serve')) {
    const frontend = join(root, 'src/frontend');
    const vite = spawn(process.execPath, [join(frontend, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '4180', '--strictPort'], {
      cwd: frontend, stdio: 'inherit',
      env: {...process.env, VITE_API_BASE_URL: '/api', RAIAR_BACKEND_URL: url, RAIAR_DEV_API_TOKEN: apiToken},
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
