import {test} from 'node:test';
import assert from 'node:assert/strict';
import {cameraBounds,contains,overlaps,rectangle,scaleFromCenter} from '../src/components/mapLayout.ts';

test('borda envolve todas as imagens e acompanha a movimentação das câmeras',()=>{
  const first={corners:rectangle([0,0],[10,10])},second={corners:rectangle([8,2],[18,12])};
  assert.deepEqual(cameraBounds([first,second]),rectangle([-2,-2],[20,14]));
  assert.deepEqual(cameraBounds([first,{corners:rectangle([12,2],[22,12])}]),rectangle([-2,-2],[24,14]));
  assert.deepEqual(cameraBounds([first]),rectangle([-2,-2],[12,12]));
  assert.equal(cameraBounds([]),null);
});

test('distingue pontos dentro, fora e na borda de um aviário',()=>{
  const area={id:1,corners:rectangle([10,10],[20,20])};
  assert.equal(contains(area,[15,15]),true);
  assert.equal(contains(area,[20,15]),true);
  assert.equal(contains(area,[21,15]),false);
});

test('redimensionamento proporcional preserva centro e geometria dos cantos',()=>{
  const original=[[0,0],[6,1],[5,4],[1,3]];
  const scaled=scaleFromCenter(original,2);
  assert.deepEqual(scaled,[[-3,-2],[9,0],[7,6],[-1,4]]);
  assert.deepEqual(scaleFromCenter(scaled,.5),original);
});

test('impede sobreposição parcial ou contenção, mas permite áreas vizinhas',()=>{
  const areas=[{id:1,corners:rectangle([10,10],[20,20])}];
  assert.equal(overlaps(rectangle([0,12],[12,18]),areas),true);
  assert.equal(overlaps(rectangle([0,0],[30,30]),areas),true);
  assert.equal(overlaps(rectangle([20,10],[30,20]),areas),false);
  assert.equal(overlaps(rectangle([12,12],[18,18]),areas,1),false);
});
