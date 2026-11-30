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
const fixture = join(root, 'src/backend/tests/fixtures/superiores-aproximadas.json');
const images = [
  join(root, '../../dados/teste-cameras-superiores/camera-1.png'),
  join(root, '../../dados/teste-cameras-superiores/camera-2.png'),
];
const previewPort = process.env.PREVIEW_PORT ?? '4184';
if (!/^\d+$/.test(previewPort) || Number(previewPort) < 1024 || Number(previewPort) > 65535) {
  throw new Error('Porta de prévia inválida.');
}
const db = testDatabase();
const apiToken = randomBytes(32).toString('hex');
const syncToken = randomBytes(32).toString('hex');
const plans = loadMapConfig(fixture);
const app = buildApp({db, apiToken, syncToken, mapPlans: plans});
const workspace = await mkdtemp(join(tmpdir(), 'raiar-mapa-'));
const headers = {Authorization: `Bearer ${apiToken}`};

try {
  await migrate(db);
  await db.query(`INSERT INTO public.raspberry (name,hostname) VALUES ('Nó de bancada','bancada');
    INSERT INTO public.aviary (name,number,type) VALUES ('Ensaio fictício · alinhamento aproximado',1,'rearing');
    INSERT INTO public.camera (name,raspberry_id,aviary_id) VALUES ('C1 · bancada',1,1),('C2 · bancada',1,1);`);
  // Exclusivo desta bancada local; não integra uma rota de imagens no backend do produto.
  app.get('/bench/view/:number', async (request, reply) => {
    const number = Number((request.params as {number: string}).number);
    if (number !== 1 && number !== 2) return reply.code(404).send();
    return reply.type('image/png').header('Cache-Control', 'no-store').send(await readFile(images[number - 1]));
  });
  // Endpoint restrito à bancada descartável: não altera o arquivo ou a instalação real.
  app.get('/bench/calibration', async () => {
    const plan = plans.get(1);
    if (!plan) return {cameras: []};
    return {length_m: plan.length_m, width_m: plan.width_m,
      cameras: plan.cameras.map(camera => ({camera_id: camera.camera_id, plane: camera.plane, largura_px:camera.largura_px, altura_px:camera.altura_px}))};
  });
  app.post('/bench/calibration', async (request, reply) => {
    try {
      const parsed = parseMapConfig(request.body);
      const plan = parsed.get(1);
      if (parsed.size !== 1 || !plan || plan.cameras.length !== 2 ||
          plan.cameras.some((camera, index) => camera.camera_id !== index + 1 ||
            camera.calibracao_id !== 'ficticia-aproximada-v1' ||
            camera.largura_px !== 1672 || camera.altura_px !== 941)) {
        return reply.code(422).send({error: 'Configuração incompatível com as imagens da bancada.'});
      }
      plans.set(1, plan);
      return {status: 'ok'};
    } catch {
      return reply.code(422).send({error: 'Posicionamento inválido.'});
    }
  });
  const url = await app.listen({host: '127.0.0.1', port: 0});
  const seed = spawn(process.env.PYTHON ?? 'python3', [join(pythonRoot, 'chicken_yolo/tests/two_independent_views_seed.py'), workspace], {
    env: {...process.env, PYTHONPATH: pythonRoot, RAIAR_SYNC_URL: url + '/ingest-analyses', RAIAR_SYNC_TOKEN: syncToken, TEST_CAMERA_1: images[0], TEST_CAMERA_2: images[1], YOLO_OFFLINE:'true', YOLO_AUTOINSTALL:'false', HF_HUB_OFFLINE:'1', MPLBACKEND:'Agg', OPENBLAS_NUM_THREADS:'2', OMP_NUM_THREADS:'2'},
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
  assert.equal(latest.cells.length, 48 * 27);
  assert.ok(latest.coverage.includes(2), 'As vistas devem ter uma região compartilhada.');
  assert.ok(latest.cells.some(value => value !== null && value > 0), 'O mapa precisa conter detecções.');
  const details = await db.query("SELECT camera_id, visible_birds FROM public.analysis ORDER BY camera_id");
  assert.equal(details.rows.length, 2);
  const peak = Math.max(...latest.cells.filter((v): v is number => v !== null));
  const overlapCells = latest.coverage.filter(value => value === 2).length;
  console.log(JSON.stringify({result:'ok', cameras:details.rows, peak, overlap_cells:overlapCells,
    detected_cells: latest.cells.filter(value => value !== null && value > 0).length}));
  if (process.env.REPORT_PATH) await writeFile(process.env.REPORT_PATH, JSON.stringify({
    description:'Imagens geradas separadamente, cobertura e alinhamento hipotéticos.',
    cameras:details.rows, peak, overlap_cells:overlapCells,
    detected_cells:latest.cells.filter(value => value !== null && value > 0).length,
    map:latest,
  }, null, 2));
  if (process.argv.includes('--serve')) {
    const frontend = join(root, 'src/frontend');
    const vite = spawn(process.execPath, [join(frontend, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', previewPort, '--strictPort'], {
      cwd: frontend, stdio: 'inherit',
      env: {...process.env, VITE_API_BASE_URL: '/api', VITE_BENCH_INDEPENDENT_VIEWS: '/api/bench/view', RAIAR_BACKEND_URL: url, RAIAR_DEV_API_TOKEN: apiToken},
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
