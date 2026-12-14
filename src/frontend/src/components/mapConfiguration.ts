import type {Point, Area} from './mapLayout';

export type MapViewport = {x:number;y:number;width:number;height:number;area?:Point[];cameras?:{camera_id:number;corners:Point[]}[]};
export type CameraCalibration = {camera_id:number;calibracao_id:string;largura_px:number;altura_px:number;image:Point[];plane:Point[]};
export type MapConfiguration = {aviary_id:number;length_m:number;width_m:number;columns:number;rows:number;window_seconds:number;area?:Point[];cameras:CameraCalibration[];layout?:MapViewport;uncalibrated_cameras?:number[]};
export type LayoutCamera = {id:number;aviaryId:number;corners:Point[];width:number;height:number};
export type GroupSnapshot = {area:Area | undefined;cameras:LayoutCamera[]};
export const defaultMapViewport:MapViewport = {x:0,y:0,width:100,height:100};

const equalPoints=(a:Point[] | undefined,b:Point[] | undefined)=>
  a===undefined || b===undefined ? a===b : a.length===b.length && a.every((p,i)=>Math.abs(p[0]-b[i][0])<1e-7 && Math.abs(p[1]-b[i][1])<1e-7);
export function groupSnapshot(id:number,areas:Area[],cameras:LayoutCamera[]):GroupSnapshot {
  return {area:areas.find(area=>area.id===id),cameras:cameras.filter(camera=>camera.aviaryId===id)};
}
export function groupChanged(before:GroupSnapshot | undefined,after:GroupSnapshot) {
  if(!before || !equalPoints(before.area?.corners,after.area?.corners) || before.cameras.length!==after.cameras.length)return true;
  return after.cameras.some(camera=>{const previous=before.cameras.find(item=>item.id===camera.id);
    return !previous || previous.width!==camera.width || previous.height!==camera.height || !equalPoints(previous.corners,camera.corners);});
}
export function fromPlane([x,y]:Point,config:MapConfiguration):Point {
  const layout=config.layout ?? defaultMapViewport;
  return [layout.x+x/config.length_m*layout.width,layout.y+(1-y/config.width_m)*layout.height];
}
function newViewport(snapshot:GroupSnapshot):MapViewport {
  const points=[...(snapshot.area?.corners ?? []),...snapshot.cameras.flatMap(camera=>camera.corners)];
  if(!points.length)return {...defaultMapViewport};
  const minX=Math.min(...points.map(p=>p[0])),maxX=Math.max(...points.map(p=>p[0]));
  const minY=Math.min(...points.map(p=>p[1])),maxY=Math.max(...points.map(p=>p[1]));
  const width=Math.max(100,(maxX-minX)*1.1),height=Math.max(100,(maxY-minY)*1.1);
  return {x:(minX+maxX-width)/2,y:(minY+maxY-height)/2,width,height};
}
export function makeGroupPlan(id:number,config:MapConfiguration | null,before:GroupSnapshot | undefined,
  after:GroupSnapshot,defaultCalibration:string):MapConfiguration {
  const base=config ?? {aviary_id:id,length_m:100,width_m:56.25,columns:100,rows:56,window_seconds:15,cameras:[]};
  let layout=config ? {...(config.layout ?? defaultMapViewport)} : newViewport(after);
  // Mover um aviário inteiro muda só sua posição no quadro, não a calibração física.
  if(config && before?.area && after.area){
    const [dx,dy]=[after.area.corners[0][0]-before.area.corners[0][0],after.area.corners[0][1]-before.area.corners[0][1]];
    if(after.area.corners.every((point,i)=>Math.abs(point[0]-before.area!.corners[i][0]-dx)<1e-7 && Math.abs(point[1]-before.area!.corners[i][1]-dy)<1e-7)
      && after.cameras.length===before.cameras.length && after.cameras.every(camera=>{
        const old=before.cameras.find(item=>item.id===camera.id);
        return old && camera.corners.every((point,i)=>Math.abs(point[0]-old.corners[i][0]-dx)<1e-7 && Math.abs(point[1]-old.corners[i][1]-dy)<1e-7);
      }))layout={...layout,x:layout.x+dx,y:layout.y+dy};
  }
  const plane=(points:Point[]):Point[] | null=>{
    const converted:Point[]=[];
    for(const [x,y] of points){
    const px=(x-layout.x)/layout.width*base.length_m,py=(1-(y-layout.y)/layout.height)*base.width_m;
    const eps=1e-7;
    if(px < -eps || py < -eps || px > base.length_m+eps || py > base.width_m+eps)
      return null;
    converted.push([Math.max(0,Math.min(base.length_m,px)),Math.max(0,Math.min(base.width_m,py))]);
    }
    return converted;
  };
  const preserve=(current:Point[],saved:Point[] | undefined)=>saved && equalPoints(current,saved) ? saved : current;
  const uncalibrated:number[]=[];
  const cameras=after.cameras.flatMap(camera=>{
    const old=base.cameras.find(item=>item.camera_id===camera.id);
    const newPlane=plane(camera.corners);
    if(!newPlane){uncalibrated.push(camera.id);return old ? [old] : [];}
    return [old ? {...old,plane:preserve(newPlane,old.plane)} : {camera_id:camera.id,calibracao_id:defaultCalibration,
      largura_px:camera.width,altura_px:camera.height,image:[[0,0],[camera.width,0],[camera.width,camera.height],[0,camera.height]] as Point[],plane:newPlane}];
  });
  const physicalArea=after.area ? plane(after.area.corners) : null;
  const area=physicalArea ? preserve(physicalArea,base.area) : base.area;
  layout={...layout,...(after.area ? {area:after.area.corners} : {}),cameras:after.cameras.map(camera=>({camera_id:camera.id,corners:camera.corners}))};
  return {...base,...(area ? {area} : {}),cameras,layout,uncalibrated_cameras:uncalibrated};
}
