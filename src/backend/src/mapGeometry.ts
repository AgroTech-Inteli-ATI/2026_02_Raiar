// Pontos em ordem de contorno. A orientação pode mudar entre o sensor (y para baixo) e o piso.
export type Point = [number, number];
type Matrix = number[];
const cross = (a: Point, b: Point, p: Point) =>
  (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);

function tolerance(polygon: Point[]) {
  const xs = polygon.map(p => p[0]), ys = polygon.map(p => p[1]);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  return 1e-10 * span * span;
}

export function isConvex(points: Point[]) {
  if (points.length !== 4 || !points.every(p => p.every(Number.isFinite))) return false;
  const eps = tolerance(points);
  const turns = points.map((p, i) => cross(p, points[(i + 1) % 4], points[(i + 2) % 4]));
  return turns.every(v => v > eps) || turns.every(v => v < -eps);
}

// Polígono de calibração convexo, bordas incluídas.
export function contains(polygon: Point[], point: Point) {
  const eps = tolerance(polygon);
  let positive = false, negative = false;
  for (let i = 0; i < polygon.length; i++) {
    const v = cross(polygon[i], polygon[(i + 1) % polygon.length], point);
    positive ||= v > eps;
    negative ||= v < -eps;
    if (positive && negative) return false;
  }
  return polygon.length >= 3 && point.every(Number.isFinite);
}

// Homografia que leva os quatro cantos do quadrado unitário aos vértices medidos.
function fromSquare([a, b, c, d]: Point[]): Matrix {
  const dx1 = b[0] - c[0], dx2 = d[0] - c[0], dx3 = a[0] - b[0] + c[0] - d[0];
  const dy1 = b[1] - c[1], dy2 = d[1] - c[1], dy3 = a[1] - b[1] + c[1] - d[1];
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / det, h = (dx1 * dy3 - dx3 * dy1) / det;
  return [b[0] - a[0] + g * b[0], d[0] - a[0] + h * d[0], a[0],
    b[1] - a[1] + g * b[1], d[1] - a[1] + h * d[1], a[1], g, h, 1];
}

function adjugate([a,b,c,d,e,f,g,h,i]: Matrix): Matrix {
  return [e*i-f*h, c*h-b*i, b*f-c*e, f*g-d*i, a*i-c*g, c*d-a*f, d*h-e*g, b*g-a*h, a*e-b*d];
}

export function makeProjection(image: Point[], plane: Point[]): (point: Point) => Point | null {
  if (!isConvex(image) || !isConvex(plane)) throw new Error('Calibração exige dois quadriláteros convexos.');
  // A escala global da matriz se cancela na divisão pela coordenada homogênea.
  const sourceInverse = adjugate(fromSquare(image)), destination = fromSquare(plane);
  const matrix = destination.map((_, i) => {
    const row = i - i % 3, column = i % 3;
    return destination[row] * sourceInverse[column] + destination[row + 1] * sourceInverse[column + 3]
      + destination[row + 2] * sourceInverse[column + 6];
  });
  return ([x, y]) => {
    const w = matrix[6] * x + matrix[7] * y + matrix[8];
    if (!w) return null;
    const result: Point = [(matrix[0] * x + matrix[1] * y + matrix[2]) / w,
      (matrix[3] * x + matrix[4] * y + matrix[5]) / w];
    return result.every(Number.isFinite) ? result : null;
  };
}
