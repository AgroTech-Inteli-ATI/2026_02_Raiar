import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import {pathId} from './schemas.js';
import type {Database} from './database.js';
import {ApiError} from './errors.js';
import {contains, type Point} from './mapGeometry.js';
import {parseMapConfig, spatialObservation, type MapPlan, type MapPlans} from './spatialConfig.js';

type Frame = {
  id: number; name: string | null; captured_at: string | null;
  status: string | null; visible_birds: number | null; spatial: unknown; after_config: boolean;
};
type Snapshot = {anchor: string | null; times: string[]; frames: Frame[]};
type CameraState = 'observed' | 'missing' | 'uncalibrated' | 'invalid';

// A única consulta fixa o histórico e as contribuições no mesmo snapshot do banco.
// Retornar timestamps como JSON mantém os microssegundos ao selecionar um instante no painel.
const snapshotSql = `WITH recent AS (
  SELECT DISTINCT captured_at FROM public.analysis
  WHERE aviary_id = $1 AND captured_at IS NOT NULL AND captured_at <= statement_timestamp()
  ORDER BY captured_at DESC LIMIT 24
), anchor AS (
  SELECT COALESCE($2::timestamptz, (SELECT max(captured_at) FROM recent)) AS moment
)
SELECT jsonb_build_object('anchor', anchor.moment,
  'times', COALESCE((SELECT jsonb_agg(captured_at ORDER BY captured_at DESC) FROM recent), '[]'::jsonb),
  'frames', COALESCE((SELECT jsonb_agg(to_jsonb(frame) ORDER BY frame.id) FROM (
    SELECT c.id, c.name, a.captured_at, a.status, a.visible_birds, a.spatial,
      NOT EXISTS (SELECT 1 FROM public.aviary_map_config m WHERE m.aviary_id=$1 AND a.captured_at < m.updated_at) AS after_config
    FROM public.camera c LEFT JOIN LATERAL (
      SELECT captured_at, status, visible_birds, payload->'espacial' AS spatial
      FROM public.analysis WHERE aviary_id = $1 AND camera_id = c.id
        AND captured_at <= anchor.moment AND captured_at <= statement_timestamp()
        AND captured_at >= anchor.moment - ($3::integer * interval '1 second')
      ORDER BY captured_at DESC, processed_at DESC, id DESC LIMIT 1
    ) a ON true WHERE c.aviary_id = $1
  ) frame), '[]'::jsonb)) AS snapshot
FROM public.aviary CROSS JOIN anchor WHERE public.aviary.id = $1`;

function compose(plan: MapPlan | undefined, snapshot: Snapshot) {
  const columns = plan?.columns ?? 0;
  const rows = plan?.rows ?? 0;
  const cells = new Array<number | null>(rows * columns).fill(null);
  const coverage = new Array<number>(cells.length).fill(0);
  const owner = new Array<number>(cells.length).fill(0);
  const cameras = snapshot.frames.map(frame => {
    const info = (status: CameraState) => ({id: frame.id, name: frame.name, captured_at: frame.captured_at, status});
    if (!frame.captured_at) return info('missing');
    if (frame.status !== 'valido') return info('invalid');
    if (!frame.after_config) return info('uncalibrated');
    if (!plan || frame.spatial == null) return info('uncalibrated');
    if (plan.uncalibrated_cameras?.includes(frame.id)) return info('uncalibrated');
    // Também verifica registros legados, que podem ter sido enviados diretamente à função SQL.
    const parsed = spatialObservation.safeParse(frame.spatial);
    if (!parsed.success || parsed.data.pontos.length !== frame.visible_birds) return info('invalid');
    const observation = parsed.data;
    const cam = plan.cameras.find(camera => camera.camera_id === frame.id
      && camera.calibracao_id === observation.calibracao_id && camera.largura_px === observation.largura_px
      && camera.altura_px === observation.altura_px);
    if (!cam) return info('uncalibrated');
    for (let i = 0; i < cells.length; i++) {
      const center: Point = [((i % columns) + .5) * plan.length_m / columns,
        (rows - Math.floor(i / columns) - .5) * plan.width_m / rows];
      if (!contains(cam.plane, center)) continue;
      coverage[i]++;
      // SQL ordena por ID. A primeira câmera válida é a dona da célula nesse instante.
      if (!owner[i]) {owner[i] = frame.id; cells[i] = 0;}
    }
    for (const point of observation.pontos) {
      if (!contains(cam.image, point)) continue;
      const projected = cam.project(point);
      if (!projected || !contains(cam.plane, projected)) continue;
      const [x,y] = projected;
      const column = Math.min(columns - 1, Math.max(0, Math.floor(x * columns / plan.length_m)));
      const row = rows - 1 - Math.min(rows - 1, Math.max(0, Math.floor(y * rows / plan.width_m)));
      const index = row * columns + column;
      if (owner[index] === frame.id) cells[index] = (cells[index] ?? 0) + 1;
    }
    return info('observed');
  });
  const maxCount = cells.reduce<number>((max, value) => Math.max(max, value ?? 0), 0);
  if (maxCount) for (let i = 0; i < cells.length; i++) {
    const count = cells[i];
    if (count !== null) cells[i] = count / maxCount;
  }
  return {rows, columns, cells, coverage, cameras};
}

const snapshotQuery = z.strictObject({at: z.iso.datetime({offset: true}).optional()});

export function registerSpatialMap(app: FastifyInstance, db: Database, plans: MapPlans) {
  app.get('/aviaries/:id/spatial-map', async request => {
    const {id} = pathId.parse(request.params);
    const {at} = snapshotQuery.parse(request.query);
    const saved = await db.query('SELECT config,updated_at FROM public.aviary_map_config WHERE aviary_id=$1', [id]);
    const currentPlan = saved.rows[0] ? parseMapConfig({aviaries:[saved.rows[0].config]}).get(id) : plans.get(id);
    const windowSeconds = currentPlan?.window_seconds ?? 30;
    const {rows} = await db.query(snapshotSql, [id, at ?? null, windowSeconds]);
    if (!rows.length) throw new ApiError(404, 'not_found', 'Aviário não encontrado.');
    const snapshot = rows[0].snapshot as Snapshot;
    // A geometria atual não deve ser aplicada silenciosamente a capturas anteriores à alteração.
    const changedAt = saved.rows[0] ? new Date(String(saved.rows[0].updated_at)).getTime() : 0;
    const plan = snapshot.anchor && changedAt && Date.parse(snapshot.anchor) < changedAt ? undefined : currentPlan;
    return {aviary_id: id, captured_at: snapshot.frames.some(frame => frame.captured_at) ? snapshot.anchor : null,
      window_seconds: windowSeconds, length_m: plan?.length_m ?? null, width_m: plan?.width_m ?? null,
      available_times: snapshot.times, ...compose(plan, snapshot)};
  });
}
