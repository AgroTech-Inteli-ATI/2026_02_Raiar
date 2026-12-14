import {getJson} from './apiClient';

export type SpatialCamera = {
  id: number;
  name: string | null;
  status: 'observed' | 'missing' | 'uncalibrated' | 'invalid';
  captured_at: string | null;
};

export type SpatialMap = {
  aviary_id: number;
  captured_at: string | null;
  window_seconds: number;
  length_m: number | null;
  width_m: number | null;
  columns: number;
  rows: number;
  cells: (number | null)[];
  coverage: number[];
  cameras: SpatialCamera[];
  available_times: string[];
};

const validTime = (value: unknown): value is string =>
  typeof value === 'string' && Number.isFinite(Date.parse(value));

export async function getSpatialMap(aviaryId: number, at: string) {
  const query = at ? '?' + new URLSearchParams({at}).toString() : '';
  const map = await getJson<SpatialMap>(`/aviaries/${aviaryId}/spatial-map${query}`);
  const invalid = () => new Error('Não foi possível ler os dados do mapa deste aviário.');
  if (!map || map.aviary_id !== aviaryId || !Number.isSafeInteger(map.columns) || map.columns < 0 ||
    !Number.isSafeInteger(map.rows) || map.rows < 0 ||
    !Array.isArray(map.cells) || !Array.isArray(map.coverage) ||
    map.cells.length !== map.columns * map.rows || map.coverage.length !== map.cells.length ||
    !map.cells.every(value => value === null || (Number.isFinite(value) && value >= 0 && value <= 1)) ||
    !map.coverage.every(value => Number.isSafeInteger(value) && value >= 0) ||
    ![map.length_m, map.width_m].every(value => value === null || (Number.isFinite(value) && value > 0)) ||
    !Number.isFinite(map.window_seconds) || map.window_seconds < 0 ||
    !(map.captured_at === null || validTime(map.captured_at)) ||
    !Array.isArray(map.available_times) || !map.available_times.every(validTime) ||
    !Array.isArray(map.cameras) || !map.cameras.every(camera => camera && Number.isSafeInteger(camera.id) &&
      (camera.name === null || typeof camera.name === 'string') &&
      ['observed', 'missing', 'uncalibrated', 'invalid'].includes(camera.status) &&
      (camera.captured_at === null || validTime(camera.captured_at)))) throw invalid();
  return map;
}

export const formatCaptureTime = (date: string) => formatter.format(new Date(date));
const formatter = new Intl.DateTimeFormat('pt-BR', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  timeZone: 'America/Sao_Paulo',
});
