import type {SpatialMap} from '../services/spatialMap';

export type Point = {x: number; y: number};
export type Layer = 'distribution' | 'coverage';
export type Plan = SpatialMap & {length_m: number; width_m: number};

export function hasGrid(map: SpatialMap): map is Plan {
  return !!map.width_m && !!map.length_m && map.columns > 0 && map.rows > 0;
}

export function readPoint(map: Plan, p: Point) {
  const column = Math.min(map.columns - 1, Math.max(0, Math.floor(p.x / map.length_m * map.columns)));
  const fromFloor = Math.min(map.rows - 1, Math.max(0, Math.floor(p.y / map.width_m * map.rows)));
  const row = map.rows - fromFloor - 1;
  const index = row * map.columns + column;
  return {coverage: map.coverage[index], intensity: map.cells[index]};
}

export function strongestPoint(map: Plan): Point | null {
  let peakIndex = -1;
  let peakValue = 0;
  map.cells.forEach((value, index) => {
    if (value !== null && value > peakValue && map.coverage[index] > 0) {
      peakValue = value;
      peakIndex = index;
    }
  });
  if (peakIndex < 0) return null;
  return {x: (peakIndex % map.columns + .5) * map.length_m / map.columns,
    y: (map.rows - Math.floor(peakIndex / map.columns) - .5) * map.width_m / map.rows};
}

const stops = [
  {at: 0, rgb: [35, 79, 94]},
  {at: .25, rgb: [63, 133, 139]},
  {at: .55, rgb: [241, 202, 105]},
  {at: .80, rgb: [238, 138, 72]},
  {at: 1, rgb: [223, 90, 57]},
];
const palette = Array.from({length: 256}, (_, index) => {
  const value = index / 255;
  const next = Math.max(1, stops.findIndex(stop => stop.at >= value));
  const lower = stops[next - 1];
  const upper = stops[next];
  const fraction = (value - lower.at) / (upper.at - lower.at);
  return lower.rgb.map((channel, c) => Math.round(channel + (upper.rgb[c] - channel) * fraction));
});
const singleCoverage = [99, 150, 158];
const sharedCoverage = [180, 225, 214];
const unobserved = [96, 111, 120];
const hatch = [118, 131, 138];

export function drawPlan(canvas: HTMLCanvasElement, map: Plan, layer: Layer) {
  const context = canvas.getContext('2d');
  if (!context) return;
  // Renderiza cada célula a partir da mesma grade usada na consulta por ponto.
  const width = Math.max(map.columns, 640);
  const height = Math.max(map.rows, Math.min(640, Math.round(width * map.width_m / map.length_m)), 1);
  canvas.width = width;
  canvas.height = height;
  const frame = context.createImageData(width, height);
  for (let row = 0; row < height; row++) {
    const start = Math.floor(row * map.rows / height) * map.columns;
    for (let column = 0; column < width; column++) {
      const index = start + Math.floor(column * map.columns / width);
      const sources = map.coverage[index];
      const value = map.cells[index];
      let rgb = (row + column) % 8 === 0 ? hatch : unobserved;
      if (sources > 0) {
        if (layer === 'coverage') rgb = sources > 1 ? sharedCoverage : singleCoverage;
        else if (value !== null) rgb = palette[Math.round(value * 255)];
      }
      const offset = (row * width + column) * 4;
      frame.data[offset] = rgb[0];
      frame.data[offset + 1] = rgb[1];
      frame.data[offset + 2] = rgb[2];
      frame.data[offset + 3] = 255;
    }
  }
  context.putImageData(frame, 0, 0);
}
