import {readFileSync} from 'node:fs';
import {z} from 'zod';
import {loadMapConfig} from '../src/spatialConfig.js';
import {contains} from '../src/mapGeometry.js';

const point = z.tuple([z.number(), z.number()]);
const check = z.object({aviary_id:z.number().int().positive(), camera_id:z.number().int().positive(),
  calibracao_id:z.string().min(1), tolerance_m:z.number().positive(),
  references:z.array(z.object({image:point, plane:point})).min(1)});

function evaluate(configPath: string, referencesPath: string) {
  const plans = loadMapConfig(configPath);
  const input = check.parse(JSON.parse(readFileSync(referencesPath, 'utf8')));
  const camera = plans.get(input.aviary_id)?.cameras.find(c => c.camera_id === input.camera_id && c.calibracao_id === input.calibracao_id);
  if (!camera) throw new Error('Câmera ou versão ausente na configuração.');
  const errors = input.references.map(({image, plane}, i) => {
    if (!contains(camera.image, image) || !contains(camera.plane, plane)) {
      throw new Error(`Referência ${i + 1} fora da área calibrada.`);
    }
    if (camera.image.some(([x,y]) => x === image[0] && y === image[1])) {
      throw new Error('Use referências independentes dos quatro pontos de calibração.');
    }
    const projected = camera.project(image);
    if (!projected) throw new Error(`Referência ${i + 1} sem projeção.`);
    return Math.hypot(plane[0] - projected[0], plane[1] - projected[1]);
  });
  const max = Math.max(...errors);
  console.log(JSON.stringify({camera_id:input.camera_id, calibracao_id:input.calibracao_id,
    references:errors.length, errors_m:errors, max_error_m:max, tolerance_m:input.tolerance_m, accepted:max <= input.tolerance_m}, null, 2));
  return max <= input.tolerance_m;
}

const [configPath, referencesPath] = process.argv.slice(2);
if (!configPath || !referencesPath) {
  console.error('Uso: npm run map:verify -- plano.json referencias.json');
  process.exitCode = 2;
} else {
  try { if (!evaluate(configPath, referencesPath)) process.exitCode = 1; }
  catch (error) { console.error(error instanceof Error ? error.message : 'Referências inválidas.'); process.exitCode = 2; }
}
