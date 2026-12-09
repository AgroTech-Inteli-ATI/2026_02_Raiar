import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fromPlane,groupChanged,groupSnapshot,makeGroupPlan} from '../src/components/mapConfiguration.ts';

const config={aviary_id:1,length_m:24,width_m:12,columns:24,rows:12,window_seconds:47,
  area:[[0,12],[24,12],[24,0],[0,0]],cameras:[
    {camera_id:1,calibracao_id:'calibracao-campo-a',largura_px:1920,altura_px:1080,
      image:[[100,100],[1800,100],[1800,1000],[100,1000]],plane:[[2,10],[10,10],[10,2],[2,2]]},
    {camera_id:2,calibracao_id:'calibracao-campo-b',largura_px:1280,altura_px:720,
      image:[[20,20],[1200,20],[1200,700],[20,700]],plane:[[12,10],[20,10],[20,2],[12,2]]},
  ]};
const area={id:1,corners:config.area.map(p=>fromPlane(p,config))};
const cameras=config.cameras.map(c=>({id:c.camera_id,aviaryId:1,corners:c.plane.map(p=>fromPlane(p,config)),width:c.largura_px,height:c.altura_px}));
const initial=groupSnapshot(1,[area],cameras);

test('altera só o aviário editado e preserva calibração e parâmetros das câmeras',()=>{
  const moved=cameras.map(c=>c.id===1 ? {...c,corners:c.corners.map(([x,y])=>[x+1,y])} : c);
  const changed=groupSnapshot(1,[area],moved);
  assert.equal(groupChanged(initial,initial),false);
  assert.equal(groupChanged(initial,changed),true);
  const plan=makeGroupPlan(1,config,initial,changed,'não-usar');
  assert.equal(plan.length_m,24);assert.equal(plan.width_m,12);assert.equal(plan.window_seconds,47);
  assert.equal(plan.columns,24);assert.equal(plan.rows,12);
  assert.equal(plan.cameras[0].calibracao_id,'calibracao-campo-a');
  assert.deepEqual(plan.cameras[0].image,config.cameras[0].image);
  assert.deepEqual(plan.cameras[1],config.cameras[1]);
  assert.notDeepEqual(plan.cameras[0].plane,config.cameras[0].plane);
});

test('mover todo o aviário mantém a calibração física e permite posições fora do quadro inicial',()=>{
  const shift=([x,y])=>[x+210,y-150];
  const shiftedArea={...area,corners:area.corners.map(shift)};
  const shiftedCameras=cameras.map(c=>({...c,corners:c.corners.map(shift)}));
  const plan=makeGroupPlan(1,config,initial,groupSnapshot(1,[shiftedArea],shiftedCameras),'não-usar');
  assert.deepEqual(plan.cameras,config.cameras);assert.deepEqual(plan.area,config.area);
  assert.deepEqual({x:plan.layout.x,y:plan.layout.y,width:plan.layout.width,height:plan.layout.height},{x:210,y:-150,width:100,height:100});
  const restored=plan.cameras[0].plane.map(p=>fromPlane(p,plan));
  restored.forEach((p,i)=>p.forEach((v,j)=>assert.ok(Math.abs(v-shiftedCameras[0].corners[i][j])<1e-8)));
});

test('salva posição fora da calibração sem inventar projeção física',()=>{
  const moved=cameras.map(c=>c.id===1 ? {...c,corners:c.corners.map(([x,y])=>[x-40,y])} : c);
  const plan=makeGroupPlan(1,config,initial,groupSnapshot(1,[area],moved),'nova');
  assert.deepEqual(plan.cameras[0],config.cameras[0]);
  assert.deepEqual(plan.cameras[1],config.cameras[1]);
  assert.deepEqual(plan.uncalibrated_cameras,[1]);
  assert.deepEqual(plan.layout.cameras.find(c=>c.camera_id===1).corners,moved[0].corners);
});
