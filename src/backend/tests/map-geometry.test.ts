import assert from 'node:assert/strict';
import test from 'node:test';
import {contains, isConvex, makeProjection, type Point} from '../src/mapGeometry.js';

test('recupera a posição no piso em perspectiva, inclusive pontos fora dos quatro controles', () => {
  // Modelo de câmera independente, com projeção em perspectiva e eixo vertical invertido.
  const imageOf = ([x,y]: Point): Point => [(20*x + 50)/(1 + .025*y), (400 - 22*y)/(1 + .025*y)];
  const plane: Point[] = [[0,0], [24,0], [24,12], [0,12]];
  const project = makeProjection(plane.map(imageOf), plane);
  for (const point of [...plane, [9,4], [17,9], [32,8]] as Point[]) {
    const result = project(imageOf(point));
    assert.ok(result && Math.hypot(result[0] - point[0], result[1] - point[1]) < 1e-8);
  }
  assert.ok(contains(plane, [24,6]));
  assert.ok(contains([...plane].reverse(), [4,6]));
  assert.ok(!contains(plane, [32,8]));
});

test('rejeita controles trocados, repetidos ou colineares', () => {
  const valid: Point[] = [[0,0],[5,0],[5,3],[0,3]];
  for (const bad of [[valid[0], valid[2], valid[1], valid[3]], [valid[0], valid[0], valid[2], valid[3]], [[0,0],[1,1],[2,2],[3,3]]] as Point[][]) {
    assert.equal(isConvex(bad), false);
    assert.throws(() => makeProjection(bad, valid));
  }
});
