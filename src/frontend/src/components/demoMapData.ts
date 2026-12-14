/** Coordenadas no piso da planta demonstrativa, em metros a partir do canto inferior esquerdo. */
import type {SpatialMap} from '../services/spatialMap';
import type {Point} from './mapGrid';
type Peak = Point & {spreadX: number; spreadY: number; weight: number};
type Capture = {time: string; activeCameras: number[]; peaks: Peak[]};

const planLength = 64;
const planWidth = 12;
const fields = [
  {camera: 1, from: 0, to: 19},
  {camera: 2, from: 14, to: 34},
  {camera: 3, from: 29, to: 48},
  {camera: 4, from: 43, to: 64},
];

// Exemplos no mesmo plano e instante, sem contagens individuais ou valores de densidade.
const captures: Capture[] = [
  {time: '08:30', activeCameras: [1, 2, 3, 4], peaks: [
    {x: 10, y: 7, spreadX: 4, spreadY: 1.6, weight: .76},
    {x: 34, y: 4.5, spreadX: 6, spreadY: 2, weight: .53},
    {x: 55, y: 7, spreadX: 4.5, spreadY: 2, weight: .63},
  ]},
  {time: '09:30', activeCameras: [1, 2, 3], peaks: [
    {x: 17, y: 5, spreadX: 4.5, spreadY: 1.7, weight: .84},
    {x: 39, y: 7, spreadX: 5, spreadY: 2.2, weight: .67},
  ]},
  {time: '10:30', activeCameras: [1, 2, 3, 4], peaks: [
    {x: 16, y: 4.5, spreadX: 4.5, spreadY: 1.8, weight: 1},
    {x: 41, y: 7.5, spreadX: 5.5, spreadY: 2, weight: .84},
    {x: 54, y: 5, spreadX: 3.3, spreadY: 1.5, weight: .47},
  ]},
];

function observes(camera: number, point: Point) {
  const field = fields[camera - 1];
  return field && point.x >= field.from && point.x <= field.to && point.y >= 1.5 && point.y <= 10.5;
}

function intensityAt(capture: Capture, point: Point) {
  let intensity = 0;
  for (const peak of capture.peaks) {
    const dx = (point.x - peak.x) / peak.spreadX;
    const dy = (point.y - peak.y) / peak.spreadY;
    intensity += peak.weight * Math.exp(-.5 * (dx * dx + dy * dy));
  }
  return Math.min(1, intensity);
}

export function demoSnapshots(): SpatialMap[] {
  const columns = 256;
  const rows = 48;
  return captures.map(capture => {
    const coverage: number[] = [];
    const cells: (number | null)[] = [];
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < columns; col++) {
        const point = {x: (col + .5) * planLength / columns, y: (rows - row - .5) * planWidth / rows};
        const count = capture.activeCameras.filter(id => observes(id, point)).length;
        coverage.push(count);
        cells.push(count ? intensityAt(capture, point) : null);
      }
    }
    return {
      aviary_id: 1, captured_at: capture.time, window_seconds: 0,
      length_m: planLength, width_m: planWidth, rows, columns, cells, coverage,
      cameras: fields.map(({camera: id}) => ({
        id, name: 'C' + id, status: capture.activeCameras.includes(id) ? 'observed' : 'missing', captured_at: null,
      })), available_times: captures.map(item => item.time),
    };
  });
}
