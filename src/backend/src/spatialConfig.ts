import {readFileSync} from 'node:fs';
import {z} from 'zod';
import {isConvex, makeProjection} from './mapGeometry.js';

const pixelSize = z.number().int().min(1).max(32768);
const identifier = z.string().min(1).max(128).refine(value => value.trim() === value && value.length > 0);
const point = z.tuple([z.number(), z.number()]);
const source = {largura_px: pixelSize, altura_px: pixelSize, calibracao_id: identifier};

export const spatialObservation = z.strictObject({...source, pontos: z.array(point).max(10000)})
  .refine(data => data.pontos.every(([x,y]) => x >= 0 && y >= 0 && x <= data.largura_px && y <= data.altura_px),
    'Ponto fora da imagem.');

const boundary = z.array(point).length(4).refine(isConvex, 'São necessários quatro vértices convexos na ordem do contorno.');
const camera = z.strictObject({
  ...source, camera_id: z.number().int().positive(), image: boundary, plane: boundary,
});
const aviary = z.strictObject({
  aviary_id: z.number().int().positive(),
  length_m: z.number().positive().max(10000), width_m: z.number().positive().max(10000),
  area: boundary.optional(),
  columns: z.number().int().min(1).max(160), rows: z.number().int().min(1).max(100),
  window_seconds: z.number().int().min(1).max(300), cameras: z.array(camera).max(128),
  layout: z.strictObject({x:z.number().finite().min(-1000000).max(1000000),y:z.number().finite().min(-1000000).max(1000000),
    width:z.number().positive().max(1000000),height:z.number().positive().max(1000000),area:boundary.optional(),
    cameras:z.array(z.strictObject({camera_id:z.number().int().positive(),corners:boundary})).max(128).optional()}).optional(),
  uncalibrated_cameras:z.array(z.number().int().positive()).max(128).optional(),
});
const config = z.strictObject({aviaries: z.array(aviary).max(100)});

export function parseMapConfig(input: unknown) {
  const {aviaries} = config.parse(input);
  const plans = aviaries.map(plan => {
    if (plan.area?.some(([x,y]) => x < 0 || x > plan.length_m || y < 0 || y > plan.width_m)) throw new Error('Área do aviário fora do mapa.');
    const keys = new Set<string>();
    const cameras = plan.cameras.map(cam => {
      const key = `${cam.camera_id}/${cam.calibracao_id}`;
      if (keys.has(key)) throw new Error(`Calibração duplicada: ${key}.`);
      keys.add(key);
      if (cam.image.some(([x,y]) => x < 0 || x > cam.largura_px || y < 0 || y > cam.altura_px)
        || cam.plane.some(([x,y]) => x < 0 || x > plan.length_m || y < 0 || y > plan.width_m)) {
        throw new Error(`Coordenada de calibração fora da área: ${key}.`);
      }
      return {...cam, project: makeProjection(cam.image, cam.plane)};
    });
    return {...plan, cameras};
  });
  const byAviary = new Map(plans.map(plan => [plan.aviary_id, plan]));
  if (byAviary.size !== plans.length) throw new Error('Aviário duplicado no arquivo de calibração.');
  return byAviary;
}

export function loadMapConfig(path = process.env.RAIAR_MAP_CONFIG) {
  if (!path) return parseMapConfig({aviaries: []});
  try {
    return parseMapConfig(JSON.parse(readFileSync(path, 'utf8')));
  } catch (cause) {
    throw new Error('Arquivo RAIAR_MAP_CONFIG inválido. Confira as dimensões, os IDs e os quatro pontos de cada câmera.', {cause});
  }
}
export type MapPlans = ReturnType<typeof parseMapConfig>;
export type MapPlan = MapPlans extends Map<number, infer Plan> ? Plan : never;
