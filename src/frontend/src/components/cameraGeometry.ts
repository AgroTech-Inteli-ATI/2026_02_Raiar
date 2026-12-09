export type Quad = [number, number][];

export function projectiveTransform(points: Quad, width: number, height: number) {
  const [[x0,y0],[x1,y1],[x2,y2],[x3,y3]] = points.map(([x,y]) => [x*width/100,y*height/100]);
  const dx1=x1-x2, dx2=x3-x2, dx3=x0-x1+x2-x3;
  const dy1=y1-y2, dy2=y3-y2, dy3=y0-y1+y2-y3;
  const det=dx1*dy2-dx2*dy1;
  if (Math.abs(det) < 1e-8) return '';
  const g=(dx3*dy2-dx2*dy3)/det, h=(dx1*dy3-dx3*dy1)/det;
  const a=(x1-x0+g*x1)/width, b=(x3-x0+h*x3)/height;
  const d=(y1-y0+g*y1)/width, e=(y3-y0+h*y3)/height;
  return `matrix3d(${a},${d},0,${g/width},${b},${e},0,${h/height},0,0,1,0,${x0},${y0},0,1)`;
}
