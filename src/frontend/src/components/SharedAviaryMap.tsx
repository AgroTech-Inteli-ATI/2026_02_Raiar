import {useCallback, useEffect, useRef, useState, type FormEvent, type PointerEvent} from 'react';
import {getJson, writeJson} from '../services/apiClient';
import {associateCameraSource, createAviary, listAvailableCameraSources, listAviaries, listCameras, listRaspberries, restoreCamera, setAviaryMapVisibility, unassignCamera,
  type AviaryRecord, type CameraSource, type RaspberryRecord} from '../services/dashboardRepository';
import {getSpatialMap, type SpatialMap} from '../services/spatialMap';
import {projectiveTransform} from './cameraGeometry';
import {cameraBounds,contains,overlaps,rectangle,scaleFromCenter,type Area,type Point} from './mapLayout';
import styles from '../styles/shared-aviary-map.module.css';

type Camera = {id:number; aviaryId:number; name:string; corners:Point[]; width:number; height:number; source:string; sourceApplied:boolean};
type Source = {id:string; label:string; width:number; height:number};
type Group = {aviary:AviaryRecord; capture:SpatialMap; sources:Source[]};
type Config = {length_m:number; width_m:number; area?:Point[]; cameras:{camera_id:number;plane:Point[];largura_px:number;altura_px:number}[]};
type View = {x:number;y:number;span:number};
type ScreenView = {x:number;y:number;width:number;height:number};
type Size = {width:number;height:number};
type Transition = {kind:'camera';id:number;sourceId:number;present:boolean} | {kind:'aviary';id:number;present:boolean};
type LayoutSnapshot = {cameras:Camera[];groups:Group[];areas:Area[];dirty:boolean;transition?:Transition};
const defaultView:View = {x:0,y:0,span:100};
const examples = Boolean(import.meta.env.VITE_BENCH_MOCK_SOURCES);
const calibration = import.meta.env.VITE_BENCH_CALIBRATION_ID || 'ficticia-aproximada-v1';

function frame(cameras:{corners:Point[]}[]):View {
  const points=cameras.flatMap(camera=>camera.corners);
  const left=Math.min(0,...points.map(p=>p[0])), right=Math.max(100,...points.map(p=>p[0]));
  const top=Math.min(0,...points.map(p=>p[1])), bottom=Math.max(100,...points.map(p=>p[1]));
  if(left===0 && right===100 && top===0 && bottom===100) return defaultView;
  const span=Math.max(right-left,bottom-top)*1.1;
  return {x:(left+right-span)/2,y:(top+bottom-span)/2,span};
}
function relative([x,y]:Point, view:View):Point {return [(x-view.x)*100/view.span,(y-view.y)*100/view.span];}
// O espaço foi definido numa proporção 16:9; preserve essa geometria em qualquer tela.
function screenView(view:View,size:Size):ScreenView {
  const height=view.span*(16/9)*size.height/size.width;
  return {x:view.x,y:view.y+(view.span-height)/2,width:view.span,height};
}
function onScreen([x,y]:Point,view:ScreenView):Point {return [(x-view.x)*100/view.width,(y-view.y)*100/view.height];}
function zoomView(view:View,size:Size,nextSpan:number,position:Point):View {
  const old=screenView(view,size),newHeight=nextSpan*(16/9)*size.height/size.width;
  const worldX=old.x+old.width*position[0],worldY=old.y+old.height*position[1];
  return {x:worldX-nextSpan*position[0],y:worldY-newHeight*position[1]-(nextSpan-newHeight)/2,span:nextSpan};
}
function fitToScreen(cameras:Camera[],size:Size,areas:Area[]=[]):View {
  const bounds=frame([...cameras,...areas]), vertical=(16/9)*size.height/size.width;
  const span=bounds.span/Math.min(1,vertical);
  return {x:bounds.x+(bounds.span-span)/2,y:bounds.y+(bounds.span-span)/2,span};
}
function convex(points:Point[]) {
  const turns=points.map((a,i)=>{const b=points[(i+1)%4],c=points[(i+2)%4];return (b[0]-a[0])*(c[1]-b[1])-(b[1]-a[1])*(c[0]-b[0]);});
  return turns.every(value=>value>0.1) || turns.every(value=>value<-.1);
}
function initialCorners(cameras:Camera[]):Point[] {
  const right=cameras.length ? Math.max(...cameras.flatMap(camera=>camera.corners.map(p=>p[0])))+8 : 8;
  return [[right,12],[right+40,12],[right+40,72],[right,72]];
}
function initialArea(id:number,cameras:Camera[],areas:Area[]):Area {
  const points=cameras.filter(camera=>camera.aviaryId===id).flatMap(camera=>camera.corners);
  if(points.length){
    const left=Math.min(...points.map(p=>p[0]))-4,right=Math.max(...points.map(p=>p[0]))+4;
    const top=Math.min(...points.map(p=>p[1]))-4,bottom=Math.max(...points.map(p=>p[1]))+4;
    return {id,corners:[[left,top],[right,top],[right,bottom],[left,bottom]]};
  }
  const left=areas.length ? Math.max(...areas.flatMap(area=>area.corners.map(p=>p[0])))+12 : 8;
  return {id,corners:[[left,12],[left+65,12],[left+65,72],[left,72]]};
}
function cameraCorners(point:Point,source?:Source):Point[] {
  const [x,y]=point,width=30,height=30*(source?.height ?? 1080)/(source?.width ?? 1280)*16/9;
  return [[x-width/2,y-height/2],[x+width/2,y-height/2],[x+width/2,y+height/2],[x-width/2,y+height/2]];
}
function Heat({capture,view,opacity}:{capture:SpatialMap;view:ScreenView;opacity:number}) {
  const ref=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const canvas=ref.current, context=canvas?.getContext('2d');
    if(!canvas || !context || !capture.columns || !capture.rows) return;
    canvas.width=capture.columns; canvas.height=capture.rows;
    const image=context.createImageData(canvas.width,canvas.height);
    capture.coverage.forEach((count,index)=>{
      const value=capture.cells[index];
      if(!count || value===null || value===0) return;
      const v=Math.max(0,Math.min(1,value ?? 0));
      const rgb=v<.5 ? [Math.round(78+326*v),Math.round(156+60*v),Math.round(153-130*v)] :
          [Math.round(241-70*(v-.5)),Math.round(186-190*(v-.5)),Math.round(88-80*(v-.5))];
      const offset=index*4;
      image.data[offset]=rgb[0]; image.data[offset+1]=rgb[1]; image.data[offset+2]=rgb[2]; image.data[offset+3]=Math.round(80+175*v);
    });
    context.putImageData(image,0,0);
  },[capture]);
  const [x,y]=onScreen([0,0],view);
  return <canvas ref={ref} className={styles.heat} aria-hidden="true" style={{left:x+'%',top:y+'%',width:10000/view.width+'%',height:10000/view.height+'%',opacity}}/>;
}

function CameraCoverage({cameras,groups,view,opacity}:{cameras:Camera[];groups:Group[];view:ScreenView;opacity:number}) {
  const colors=['#156f80','#bd641b','#6553a0','#3c793f','#a43c69','#2858a4'];
  return <div className={styles.cameraCoverage} style={{opacity}}>
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      {cameras.map((camera,index)=>{
        const observed=groups.find(group=>group.aviary.id===camera.aviaryId)?.capture.cameras.find(item=>item.id===camera.id)?.status==='observed';
        const color=colors[index%colors.length];
        return <polygon key={camera.id} points={camera.corners.map(point=>onScreen(point,view).join(',')).join(' ')} fill={color} fillOpacity=".14" stroke={color} strokeWidth="2" strokeDasharray={observed ? undefined : '5 4'} vectorEffect="non-scaling-stroke"/>;
      })}
    </svg>
    {cameras.map((camera,index)=>{
      const [x,y]=onScreen(camera.corners[0],view),observed=groups.find(group=>group.aviary.id===camera.aviaryId)?.capture.cameras.find(item=>item.id===camera.id)?.status==='observed';
      return <span key={camera.id} className={styles.coverageLabel} style={{left:x+'%',top:y+'%',backgroundColor:colors[index%colors.length]}}>{camera.name}{!observed && ' · sem observação'}</span>;
    })}
  </div>;
}

export default function SharedAviaryMap() {
  const [groups,setGroups]=useState<Group[]>([]);
  const [cameras,setCameras]=useState<Camera[]>([]);
  const [areas,setAreas]=useState<Area[]>([]);
  const [available,setAvailable]=useState<CameraSource[]>([]);
  const [raspberries,setRaspberries]=useState<RaspberryRecord[]>([]);
  const [sidebarOpen,setSidebarOpen]=useState(()=>typeof window==='undefined' || !window.matchMedia('(max-width: 700px)').matches);
  const [infoSource,setInfoSource]=useState<number | null>(null);
  const [selected,setSelected]=useState<number | null>(null);
  const [pendingRemoval,setPendingRemoval]=useState<number | null>(null);
  const [pendingAviaryRemoval,setPendingAviaryRemoval]=useState<number | null>(null);
  const [pendingAviary,setPendingAviary]=useState<{source:CameraSource;point:Point} | null>(null);
  const [newAviaryType,setNewAviaryType]=useState<'rearing'|'normal'>('rearing');
  const [view,setView]=useState<View>(defaultView);
  const [size,setSize]=useState({width:1000,height:563});
  const [mode,setMode]=useState<'map'|'edit'>('map');
  const [panning,setPanning]=useState(false);
  const [coverage,setCoverage]=useState(false);
  const [showDistribution,setShowDistribution]=useState(true);
  const [intensity,setIntensity]=useState(65);
  const [coverageIntensity,setCoverageIntensity]=useState(100);
  const [imageIntensity,setImageIntensity]=useState(100);
  const [showImages,setShowImages]=useState(true);
  const [openMapMenu,setOpenMapMenu]=useState<'view'|'layers' | null>(null);
  const [draftArea,setDraftArea]=useState<Point[] | null>(null);
  const [aviaryName,setAviaryName]=useState('');
  const [aviaryType,setAviaryType]=useState<'rearing'|'normal'>('rearing');
  const [busy,setBusy]=useState(false);
  const [loading,setLoading]=useState(true);
  const [dirty,setDirty]=useState(false);
  const [undoStack,setUndoStack]=useState<LayoutSnapshot[]>([]);
  const [redoStack,setRedoStack]=useState<LayoutSnapshot[]>([]);
  const [expanded,setExpanded]=useState(false);
  const [message,setMessage]=useState('');
  const stage=useRef<HTMLDivElement>(null);
  const toolbar=useRef<HTMLDivElement>(null);
  const incoming=useRef<HTMLDivElement>(null);
  const spaceHeld=useRef(false);
  const drawing=useRef<{pointer:number;start:Point;clientX:number;clientY:number}|null>(null);
  const areaMove=useRef<{id:number;pointer:number;start:Point;clientX:number;clientY:number;original:Point[];cameras:{id:number;corners:Point[]}[];wasDirty:boolean;moved:boolean}|null>(null);
  const drag=useRef<{id:number;pointer:number;corner:number|null;start:Point;original:Point[];originalArea:Area | undefined;wasDirty:boolean;moved:boolean}|null>(null);
  const pan=useRef<{pointer:number;clientX:number;clientY:number;view:View;moved:boolean}|null>(null);
  const touches=useRef(new Map<number,Point>());
  const pinch=useRef<{view:View;distance:number;midpoint:Point}|null>(null);
  const areaDrag=useRef<{id:number;corner:number;pointer:number;original:Point[];wasDirty:boolean}|null>(null);
  const rotation=useRef<{id:number;pointer:number;center:Point;angle:number;original:Point[];wasDirty:boolean}|null>(null);
  const scaling=useRef<{id:number;pointer:number;center:Point;distance:number;original:Point[];wasDirty:boolean}|null>(null);
  const gesture=useRef<{snapshot:LayoutSnapshot;changed:boolean}|null>(null);
  const sourceDrag=useRef<{source:CameraSource;pointer:number;startX:number;startY:number;moved:boolean}|null>(null);
  const [ghost,setGhost]=useState<{source:CameraSource;x:number;y:number}|null>(null);
  const [draggingCamera,setDraggingCamera]=useState(false);
  const chosen=cameras.find(camera=>camera.id===selected);
  const screen=screenView(view,size);
  const fit=fitToScreen(cameras,size,areas);

  useEffect(()=>{
    if(!openMapMenu)return;
    const dismiss=(event:globalThis.PointerEvent)=>{if(event.target instanceof Node && !toolbar.current?.contains(event.target))setOpenMapMenu(null);};
    const escape=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setOpenMapMenu(null);}};
    document.addEventListener('pointerdown',dismiss);document.addEventListener('keydown',escape,true);
    return ()=>{document.removeEventListener('pointerdown',dismiss);document.removeEventListener('keydown',escape,true);};
  },[openMapMenu]);
  useEffect(()=>{if(mode!=='map')setOpenMapMenu(null);},[mode]);

  function snapshot():LayoutSnapshot {
    return {cameras:cameras.map(camera=>({...camera,corners:camera.corners.map(p=>[...p] as Point)})),groups:[...groups],
      areas:areas.map(area=>({...area,corners:area.corners.map(p=>[...p] as Point)})),dirty};
  }
  function saveUndo(entry:LayoutSnapshot,transition?:Transition) {setUndoStack(current=>[...current.slice(-99),{...entry,transition}]);setRedoStack([]);}
  function startGesture() {gesture.current={snapshot:snapshot(),changed:false};}
  function markGesture() {if(gesture.current)gesture.current.changed=true;}
  function finishGesture(accept:boolean) {const entry=gesture.current;gesture.current=null;if(accept && entry?.changed)saveUndo(entry.snapshot);}
  function clearHistory() {setUndoStack([]);setRedoStack([]);gesture.current=null;}
  function restoreLayout(entry:LayoutSnapshot) {
    setGroups(entry.groups);setCameras(entry.cameras.map(camera=>({...camera,corners:camera.corners.map(p=>[...p] as Point)})));
    setAreas(entry.areas.map(area=>({...area,corners:area.corners.map(p=>[...p] as Point)})));
    setSelected(null);setDirty(entry.dirty || Boolean(entry.transition));setMessage('');
  }
  async function travel(direction:'undo'|'redo') {
    const stack=direction==='undo' ? undoStack : redoStack;
    if(busy || !stack.length || gesture.current)return;
    const entry=stack[stack.length-1],transition=entry.transition;
    const inverse:LayoutSnapshot={...snapshot(),transition:transition ? {...transition,present:!transition.present} : undefined};
    setBusy(true);
    try {
      if(transition?.kind==='camera'){
        if(transition.present)await restoreCamera(transition.id,transition.sourceId);else await unassignCamera(transition.id);
      }else if(transition?.kind==='aviary')await setAviaryMapVisibility(transition.id,transition.present);
      if(direction==='undo'){setUndoStack(stack.slice(0,-1));setRedoStack(current=>[...current,inverse]);}
      else {setRedoStack(stack.slice(0,-1));setUndoStack(current=>[...current,inverse]);}
      restoreLayout(entry);if(transition)setAvailable(await listAvailableCameraSources().catch(()=>available));
    }catch(error){setMessage(error instanceof Error ? error.message : 'Não foi possível desfazer a operação.');}
    finally{setBusy(false);}
  }
  function undo() {void travel('undo');}
  function redo() {void travel('redo');}

  const load=useCallback(async()=>{
    setLoading(true);setMessage('');
    try {
      const [aviaries,records,availableSources,devices]=await Promise.all([listAviaries(),listCameras(),listAvailableCameraSources(),listRaspberries().catch(()=>[])]);
      const all=await Promise.all(aviaries.map(async aviary=>{
        const [capture,config,sourceData]=await Promise.all([
          getSpatialMap(aviary.id,''),getJson<Config|null>(`/aviaries/${aviary.id}/map-configuration`),
          examples ? getJson<{sources:Source[];active:Record<string,string>;assigned:Record<string,string>}>(`/bench/aviaries/${aviary.id}/sources`) : Promise.resolve({sources:[],active:{},assigned:{}}),
        ]);
        return {aviary,capture,config,sourceData};
      }));
      const next:Camera[]=[];
      for(const item of all) for(const record of records.filter(camera=>camera.aviary_id===item.aviary.id && camera.active!==false)) {
        const saved=item.config?.cameras.find(camera=>camera.camera_id===record.id);
        const sourceId=(item.sourceData.active as Record<string,string>)[String(record.id)] || (item.sourceData.assigned as Record<string,string>)[String(record.id)] || '';
        const source=item.sourceData.sources.find(source=>source.id===sourceId);
        const corners:Point[]=saved && item.config ? saved.plane.map(([x,y])=>[x/item.config!.length_m*100,(1-y/item.config!.width_m)*100]) : initialCorners(next);
        next.push({id:record.id,aviaryId:item.aviary.id,name:record.name || `Câmera ${record.id}`,corners,
          width:source?.width || saved?.largura_px || 1280,height:source?.height || saved?.altura_px || 1080,source:sourceId,sourceApplied:Boolean((item.sourceData.active as Record<string,string>)[String(record.id)])});
      }
      const nextAreas:Area[]=[];
      for(const item of all){
        const saved=item.config;
        nextAreas.push(saved?.area ? {id:item.aviary.id,corners:saved.area.map(([x,y])=>[x/saved.length_m*100,(1-y/saved.width_m)*100])} : initialArea(item.aviary.id,next,nextAreas));
      }
      setGroups(all.map(({aviary,capture,sourceData})=>({aviary,capture,sources:sourceData.sources})));
      setAreas(nextAreas);setCameras(next);setAvailable(availableSources);setRaspberries(devices);
      setSelected(null);setView(fitToScreen(next,size,nextAreas));setDirty(false);clearHistory();
      return true;
    } catch(error){setMessage(error instanceof Error ? error.message : 'Não foi possível carregar o mapa.');return false;}
    finally {setLoading(false);}
  },[]);
  useEffect(()=>{void load();},[load]);
  useEffect(()=>{
    const onKey=(event:KeyboardEvent)=>{
      const target=event.target;
      if(busy || draftArea || pendingRemoval!==null || pendingAviary!==null || pendingAviaryRemoval!==null || !(event.ctrlKey || event.metaKey) || event.altKey ||
        (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))))return;
      const key=event.key.toLowerCase();
      if(key==='z' && !event.shiftKey && undoStack.length){event.preventDefault();setMode('edit');undo();}
      else if((key==='y' || (key==='z' && event.shiftKey)) && redoStack.length){event.preventDefault();setMode('edit');redo();}
    };
    window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey);
  },[mode,busy,draftArea,pendingRemoval,pendingAviary,pendingAviaryRemoval,undoStack,redoStack,cameras,areas,groups,available,dirty]);
  useEffect(()=>{
    const down=(event:KeyboardEvent)=>{if(event.code==='Space' && !(event.target instanceof HTMLInputElement) && !(event.target instanceof HTMLSelectElement) && !(event.target instanceof HTMLTextAreaElement)){
      spaceHeld.current=true;if(event.target===stage.current)event.preventDefault();
    }};
    const up=(event:KeyboardEvent)=>{if(event.code==='Space')spaceHeld.current=false;};
    const reset=()=>{spaceHeld.current=false;};
    window.addEventListener('keydown',down);window.addEventListener('keyup',up);window.addEventListener('blur',reset);
    return ()=>{window.removeEventListener('keydown',down);window.removeEventListener('keyup',up);window.removeEventListener('blur',reset);};
  },[]);
  useEffect(()=>{
    let active=true;
    const refresh=()=>listAvailableCameraSources().then(items=>{
      if(!active)return;
      setAvailable(items);
    }).catch(()=>{if(active)setMessage('Não foi possível atualizar as câmeras disponíveis.');});
    void refresh();const timer=window.setInterval(refresh,10000);
    return ()=>{active=false;window.clearInterval(timer);};
  },[]);
  useEffect(()=>{
    const node=stage.current;if(!node)return;
    let first=true;
    const observer=new ResizeObserver(([entry])=>{
      const measured={width:Math.max(1,entry.contentRect.width),height:Math.max(1,entry.contentRect.height)};
      setSize(measured);
      if(first){setView(fitToScreen(cameras,measured,areas));first=false;}
    });
    observer.observe(node);return ()=>observer.disconnect();
  },[loading]);

  function zoomAt(factor:number,position:Point=[.5,.5]) {
    setView(current=>zoomView(current,size,Math.max(fit.span/8,Math.min(fit.span*4,current.span/factor)),position));
  }
  useEffect(()=>{
    const node=stage.current;if(!node)return;
    const wheel=(event:WheelEvent)=>{
      event.preventDefault();
      const box=node.getBoundingClientRect(),position:Point=[(event.clientX-box.left)/box.width,(event.clientY-box.top)/box.height];
      setView(current=>zoomView(current,size,Math.max(fit.span/8,Math.min(fit.span*4,current.span*(event.deltaY>0?1.15:1/1.15))),position));
    };
    node.addEventListener('wheel',wheel,{passive:false});return()=>node.removeEventListener('wheel',wheel);
  },[loading,size,fit.span]);

  function update(id:number,change:Partial<Camera>,followArea=true) {
    if(busy)return;
    const target=cameras.find(camera=>camera.id===id);
    if(followArea && target && change.corners){
      const corners=cameraBounds(cameras.filter(camera=>camera.aviaryId===target.aviaryId).map(camera=>camera.id===id ? {...camera,corners:change.corners!} : camera));
      if(corners && overlaps(corners,areas,target.aviaryId)){setMessage('O aviário não pode ocupar a área de outro aviário.');return;}
      if(corners)setAreas(current=>current.map(area=>area.id===target.aviaryId ? {...area,corners} : area));
    }
    setCameras(current=>current.map(camera=>camera.id===id ? {...camera,...change} : camera));
    setDirty(true);setMessage('');
  }
  function coords(event:PointerEvent):Point {
    const box=stage.current!.getBoundingClientRect();
    return [screen.x+(event.clientX-box.left)/box.width*screen.width,screen.y+(event.clientY-box.top)/box.height*screen.height];
  }
  function start(event:PointerEvent,camera:Camera,corner:number|null) {
    if(mode!=='edit' || busy || touches.current.size>1 || event.button>0 || spaceHeld.current)return;
    startGesture();
    event.preventDefault();event.stopPropagation();setSelected(camera.id);
    const area=areas.find(item=>item.id===camera.aviaryId);
    drag.current={id:camera.id,pointer:event.pointerId,corner,start:coords(event),original:camera.corners.map(p=>[...p] as Point),originalArea:area ? {...area,corners:area.corners.map(p=>[...p] as Point)} : undefined,wasDirty:dirty,moved:false};
    if(corner===null)setDraggingCamera(true);
    stage.current?.setPointerCapture(event.pointerId);
  }
  function startArea(event:PointerEvent,area:Area) {
    startGesture();
    areaMove.current={id:area.id,pointer:event.pointerId,start:coords(event),clientX:event.clientX,clientY:event.clientY,
      original:area.corners.map(p=>[...p] as Point),cameras:cameras.filter(camera=>camera.aviaryId===area.id)
        .map(camera=>({id:camera.id,corners:camera.corners.map(p=>[...p] as Point)})),wasDirty:dirty,moved:false};
    stage.current?.setPointerCapture(event.pointerId);
  }
  function move(event:PointerEvent) {
    if(touches.current.has(event.pointerId)) touches.current.set(event.pointerId,[event.clientX,event.clientY]);
    if(pinch.current && touches.current.size>=2){
      const [a,b]=Array.from(touches.current.values()), box=stage.current!.getBoundingClientRect();
      const midpoint:Point=[(a[0]+b[0])/2,(a[1]+b[1])/2], distance=Math.hypot(a[0]-b[0],a[1]-b[1]);
      const start=pinch.current, position:Point=[(start.midpoint[0]-box.left)/box.width,(start.midpoint[1]-box.top)/box.height];
      const span=Math.max(fit.span/8,Math.min(fit.span*4,start.view.span*start.distance/Math.max(distance,1)));
      const zoomed=zoomView(start.view,size,span,position), visible=screenView(zoomed,size);
      setView({...zoomed,x:zoomed.x-(midpoint[0]-start.midpoint[0])/box.width*visible.width,
        y:zoomed.y-(midpoint[1]-start.midpoint[1])/box.height*visible.height});
      return;
    }
    if(sourceDrag.current?.pointer===event.pointerId){
      const op=sourceDrag.current;
      if(!op.moved && Math.hypot(event.clientX-op.startX,event.clientY-op.startY)>6){op.moved=true;setMode('edit');setInfoSource(null);}
      if(op.moved)setGhost({source:op.source,x:event.clientX,y:event.clientY});return;
    }
    if(drawing.current?.pointer===event.pointerId){
      const op=drawing.current,p=coords(event);
      if(Math.hypot(event.clientX-op.clientX,event.clientY-op.clientY)>8)setDraftArea(rectangle(op.start,p));
      return;
    }
    if(areaMove.current?.pointer===event.pointerId){
      const op=areaMove.current,p=coords(event),dx=p[0]-op.start[0],dy=p[1]-op.start[1];
      if(Math.hypot(event.clientX-op.clientX,event.clientY-op.clientY)>3)op.moved=true;
      if(!op.moved)return;
      markGesture();
      setAreas(current=>current.map(area=>area.id===op.id ? {...area,corners:op.original.map(([x,y])=>[x+dx,y+dy])} : area));
      setCameras(current=>current.map(camera=>{const saved=op.cameras.find(item=>item.id===camera.id);return saved ? {...camera,corners:saved.corners.map(([x,y])=>[x+dx,y+dy])} : camera;}));
      setDirty(true);return;
    }
    if(areaDrag.current?.pointer===event.pointerId){
      const op=areaDrag.current,p=coords(event);
      const opposite=op.original[(op.corner+2)%4],corners=rectangle(p,opposite);
      if(corners[2][0]-corners[0][0]<2 || corners[2][1]-corners[0][1]<2 || overlaps(corners,areas,op.id))return;
      if(corners.every((point,index)=>Math.hypot(point[0]-op.original[index][0],point[1]-op.original[index][1])<.001) && !gesture.current?.changed)return;
      markGesture();
      setAreas(current=>current.map(area=>area.id===op.id ? {...area,corners} : area));setDirty(true);return;
    }
    if(rotation.current?.pointer===event.pointerId){
      const op=rotation.current,p=coords(event),sx=size.width/screen.width,sy=size.height/screen.height;
      const angle=Math.atan2((p[1]-op.center[1])*sy,(p[0]-op.center[0])*sx)-op.angle;
      const corners:Point[]=op.original.map(([x,y])=>{const dx=(x-op.center[0])*sx,dy=(y-op.center[1])*sy;
        return [op.center[0]+(dx*Math.cos(angle)-dy*Math.sin(angle))/sx,op.center[1]+(dx*Math.sin(angle)+dy*Math.cos(angle))/sy];});
      if((Math.abs(angle)>.001 || gesture.current?.changed) && convex(corners)){markGesture();update(op.id,{corners});}return;
    }
    if(scaling.current?.pointer===event.pointerId){
      const op=scaling.current,p=coords(event),sx=size.width/screen.width,sy=size.height/screen.height;
      const distance=Math.hypot((p[0]-op.center[0])*sx,(p[1]-op.center[1])*sy);
      const factor=Math.max(.1,Math.min(10,distance/op.distance)),corners=scaleFromCenter(op.original,factor);
      if((Math.abs(factor-1)>.001 || gesture.current?.changed) && convex(corners)){markGesture();update(op.id,{corners});}return;
    }
    const hand=pan.current;
    if(hand && hand.pointer===event.pointerId){
      const box=stage.current!.getBoundingClientRect(),oldScreen=screenView(hand.view,size);
      if(Math.hypot(event.clientX-hand.clientX,event.clientY-hand.clientY)>3)hand.moved=true;
      setView({...hand.view,x:hand.view.x-(event.clientX-hand.clientX)/box.width*oldScreen.width,
        y:hand.view.y-(event.clientY-hand.clientY)/box.height*oldScreen.height});
      return;
    }
    const op=drag.current;if(!op || op.pointer!==event.pointerId)return;
    const p=coords(event), dx=p[0]-op.start[0],dy=p[1]-op.start[1];
    if(Math.hypot(dx,dy)>.2)op.moved=true;
    if(!op.moved)return;
    const corners:Point[]=op.original.map((point,index)=>op.corner===null ? [point[0]+dx,point[1]+dy] : index===op.corner ? p : point);
    if(convex(corners)){
      const center:Point=[corners.reduce((sum,point)=>sum+point[0],0)/4,corners.reduce((sum,point)=>sum+point[1],0)/4];
      markGesture();update(op.id,{corners},op.corner!==null || !op.originalArea || contains(op.originalArea,center));
    }
  }
  function touchStart(event:PointerEvent) {
    if(event.pointerType!=='touch' || busy || (event.target instanceof Element && event.target.closest('[data-map-controls]')))return;
    touches.current.set(event.pointerId,[event.clientX,event.clientY]);
    if(touches.current.size===2){
      const [a,b]=Array.from(touches.current.values());
      if(gesture.current)restoreLayout(gesture.current.snapshot);
      if(drag.current){const op=drag.current;setCameras(current=>current.map(camera=>camera.id===op.id ? {...camera,corners:op.original} : camera));if(op.originalArea)setAreas(current=>current.map(area=>area.id===op.originalArea!.id ? op.originalArea! : area));setDirty(op.wasDirty);}
      if(rotation.current){const op=rotation.current;setCameras(current=>current.map(camera=>camera.id===op.id ? {...camera,corners:op.original} : camera));setDirty(op.wasDirty);}
      if(scaling.current){const op=scaling.current;setCameras(current=>current.map(camera=>camera.id===op.id ? {...camera,corners:op.original} : camera));setDirty(op.wasDirty);}
      if(areaDrag.current){const op=areaDrag.current;setAreas(current=>current.map(area=>area.id===op.id ? {...area,corners:op.original} : area));setDirty(op.wasDirty);}
      if(areaMove.current){const op=areaMove.current;setAreas(current=>current.map(area=>area.id===op.id ? {...area,corners:op.original} : area));setCameras(current=>current.map(camera=>{const saved=op.cameras.find(item=>item.id===camera.id);return saved ? {...camera,corners:saved.corners} : camera;}));setDirty(op.wasDirty);}
      finishGesture(false);drag.current=null;pan.current=null;drawing.current=null;setDraftArea(null);areaDrag.current=null;areaMove.current=null;rotation.current=null;scaling.current=null;sourceDrag.current=null;setGhost(null);setDraggingCamera(false);setPanning(true);
      pinch.current={view,distance:Math.max(1,Math.hypot(a[0]-b[0],a[1]-b[1])),midpoint:[(a[0]+b[0])/2,(a[1]+b[1])/2]};
      stage.current?.setPointerCapture(event.pointerId);
    }
  }
  function endPointer(event:PointerEvent) {
    touches.current.delete(event.pointerId);
    if(pinch.current){
      pinch.current=null;
      const remaining=Array.from(touches.current.entries())[0];
      if(remaining){pan.current={pointer:remaining[0],clientX:remaining[1][0],clientY:remaining[1][1],view,moved:true};return;}
    }
    if(drawing.current?.pointer===event.pointerId){
      const op=drawing.current;drawing.current=null;
      const p=coords(event),left=Math.min(op.start[0],p[0]),right=Math.max(op.start[0],p[0]),top=Math.min(op.start[1],p[1]),bottom=Math.max(op.start[1],p[1]);
      const box=stage.current!.getBoundingClientRect();
      if(event.type==='pointerup' && (right-left)/screen.width*box.width>=24 && (bottom-top)/screen.height*box.height>=24){
        const corners=rectangle(op.start,p);
        if(overlaps(corners,areas)){setDraftArea(null);setMessage('Desenhe o novo aviário em um espaço que não ocupe outro aviário.');}
        else {setDraftArea(corners);setAviaryName(`Aviário ${Math.max(0,...groups.map(group=>group.aviary.number))+1}`);setMessage('');}
      }else{setDraftArea(null);if(event.type==='pointerup')setSelected(null);}
      return;
    }
    if(areaMove.current?.pointer===event.pointerId){
      const op=areaMove.current;areaMove.current=null;
      const p=coords(event),dx=p[0]-op.start[0],dy=p[1]-op.start[1],final=op.original.map(([x,y])=>[x+dx,y+dy] as Point);
      if(event.type!=='pointerup' || (op.moved && overlaps(final,areas,op.id))){
        setAreas(current=>current.map(area=>area.id===op.id ? {...area,corners:op.original} : area));
        setCameras(current=>current.map(camera=>{const saved=op.cameras.find(item=>item.id===camera.id);return saved ? {...camera,corners:saved.corners} : camera;}));setDirty(op.wasDirty);
        finishGesture(false);if(event.type==='pointerup')setMessage('O aviário não pode ocupar a área de outro aviário.');
      }else if(!op.moved)setSelected(null);
      else setMessage('');
      if(event.type==='pointerup' && (!op.moved || !overlaps(final,areas,op.id)))finishGesture(true);
      return;
    }
    if(sourceDrag.current?.pointer===event.pointerId){
      const {source,moved}=sourceDrag.current;sourceDrag.current=null;setGhost(null);
      if(event.type!=='pointerup')return;
      if(!moved){setInfoSource(current=>current===source.id ? null : source.id);return;}
      const box=stage.current?.getBoundingClientRect();
      if(!box || event.clientX<box.left || event.clientX>box.right || event.clientY<box.top || event.clientY>box.bottom)return;
      const point=coords(event),targets=areas.filter(area=>contains(area,point));
      if(targets.length===1)void addCamera(source,targets[0].id,point);
      else if(targets.length)setMessage('Solte a câmera em uma área de aviário por vez.');
      else {setNewAviaryType('rearing');setPendingAviary({source,point});}
      return;
    }
    if(areaDrag.current?.pointer===event.pointerId){const op=areaDrag.current;areaDrag.current=null;if(event.type!=='pointerup'){setAreas(current=>current.map(area=>area.id===op.id ? {...area,corners:op.original} : area));setDirty(op.wasDirty);}finishGesture(event.type==='pointerup');}
    if(rotation.current?.pointer===event.pointerId){const op=rotation.current;rotation.current=null;if(event.type!=='pointerup'){if(gesture.current)restoreLayout(gesture.current.snapshot);else {setCameras(current=>current.map(camera=>camera.id===op.id ? {...camera,corners:op.original} : camera));setDirty(op.wasDirty);}}finishGesture(event.type==='pointerup');}
    if(scaling.current?.pointer===event.pointerId){const op=scaling.current;scaling.current=null;if(event.type!=='pointerup'){if(gesture.current)restoreLayout(gesture.current.snapshot);else {setCameras(current=>current.map(camera=>camera.id===op.id ? {...camera,corners:op.original} : camera));setDirty(op.wasDirty);}}finishGesture(event.type==='pointerup');}
    if(drag.current?.pointer===event.pointerId){
      const op=drag.current;drag.current=null;setDraggingCamera(false);
      const box=incoming.current?.getBoundingClientRect();
      const p=coords(event),dx=p[0]-op.start[0],dy=p[1]-op.start[1];
      const center:Point=[op.original.reduce((sum,point)=>sum+point[0],0)/4+dx,op.original.reduce((sum,point)=>sum+point[1],0)/4+dy];
      if(event.type!=='pointerup') {setCameras(current=>current.map(camera=>camera.id===op.id ? {...camera,corners:op.original} : camera));if(op.originalArea)setAreas(current=>current.map(area=>area.id===op.originalArea!.id ? op.originalArea! : area));setDirty(op.wasDirty);finishGesture(false);}
      else if(op.corner===null && op.moved && ((op.originalArea && !contains(op.originalArea,center)) || (box && event.clientX>=box.left && event.clientX<=box.right && event.clientY>=box.top && event.clientY<=box.bottom))){
        setCameras(current=>current.map(camera=>camera.id===op.id ? {...camera,corners:op.original} : camera));if(op.originalArea)setAreas(current=>current.map(area=>area.id===op.originalArea!.id ? op.originalArea! : area));setDirty(op.wasDirty);finishGesture(false);setPendingRemoval(op.id);
      } else finishGesture(true);
    }
    if(pan.current?.pointer===event.pointerId){if(event.type==='pointerup' && !pan.current.moved && mode==='edit')setSelected(null);pan.current=null;}
    if(!pan.current)setPanning(false);
  }
  function adjust(kind:'rotate'|'scale',amount:number) {
    if(!chosen || busy)return;
    const center:Point=[chosen.corners.reduce((sum,p)=>sum+p[0],0)/4,chosen.corners.reduce((sum,p)=>sum+p[1],0)/4];
    const a=kind==='rotate' ? amount*Math.PI/180 : 0, scale=kind==='scale' ? amount : 1;
    const corners:Point[]=chosen.corners.map(([x,y])=>{
      const px=(x-center[0])*size.width/screen.width,py=(y-center[1])*size.height/screen.height;
      return [center[0]+scale*(px*Math.cos(a)-py*Math.sin(a))*screen.width/size.width,center[1]+scale*(px*Math.sin(a)+py*Math.cos(a))*screen.height/size.height];
    });
    if(convex(corners)){saveUndo(snapshot());update(chosen.id,{corners});}
  }
  async function addAviary(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();if(!aviaryName.trim() || !draftArea)return;
    if(overlaps(draftArea,areas)){setMessage('Desenhe o novo aviário em um espaço que não ocupe outro aviário.');return;}
    const before=snapshot();setBusy(true);setMessage('');
    try {
      const aviary=await createAviary(aviaryName.trim(),Math.max(0,...groups.map(group=>group.aviary.number))+1,aviaryType);
      const [capture,sourceData]=await Promise.all([getSpatialMap(aviary.id,''),examples ?
        getJson<{sources:Source[]}>(`/bench/aviaries/${aviary.id}/sources`) : Promise.resolve({sources:[]})]);
      const area={id:aviary.id,corners:draftArea},nextAreas=[...areas,area];
      setGroups(current=>[...current,{aviary,capture,sources:sourceData.sources}]);setAreas(nextAreas);
      setDirty(true);setDraftArea(null);saveUndo(before,{kind:'aviary',id:aviary.id,present:false});
      setAviaryName('');setMode('edit');
    }catch(error){setMessage(error instanceof Error ? error.message : 'Não foi possível criar o aviário.');}
    finally{setBusy(false);}
  }
  async function addAviaryFromSource(availableSource:CameraSource,point:Point,type:'rearing'|'normal') {
    const sourceId=availableSource.origin==='example' && availableSource.source_key.startsWith('example:') ? availableSource.source_key.slice(8) : '';
    const source=groups.flatMap(group=>group.sources).find(item=>item.id===sourceId);
    const corners=cameraBounds([{corners:cameraCorners(point,source)}])!;
    if(overlaps(corners,areas)){setMessage('Não há espaço para a imagem sem ocupar outro aviário.');return;}
    const number=Math.max(0,...groups.map(group=>group.aviary.number))+1;
    const before=snapshot();setBusy(true);setMessage('');
    try {
      const aviary=await createAviary(`Aviário ${number}`,number,type);
      const [capture,sourceData]=await Promise.all([getSpatialMap(aviary.id,''),examples ?
        getJson<{sources:Source[]}>(`/bench/aviaries/${aviary.id}/sources`) : Promise.resolve({sources:[]})]);
      setGroups(current=>[...current,{aviary,capture,sources:sourceData.sources}]);
      setAreas(current=>[...current,{id:aviary.id,corners}]);setDirty(true);
      await addCamera(availableSource,aviary.id,point,sourceData.sources,false);
      saveUndo(before,{kind:'aviary',id:aviary.id,present:false});
    }catch(error){setMessage(error instanceof Error ? error.message : 'Não foi possível criar o aviário.');}
    finally{setBusy(false);}
  }
  async function addCamera(availableSource:CameraSource,aviaryId:number,point:Point,sourceList?:Source[],recordHistory=true) {
    const sourceId=availableSource.origin==='example' && availableSource.source_key.startsWith('example:') ? availableSource.source_key.slice(8) : '';
    const source=(sourceList ?? groups.find(group=>group.aviary.id===aviaryId)?.sources ?? []).find(item=>item.id===sourceId);
    const corners=cameraCorners(point,source);
    const areaCorners=cameraBounds([...cameras.filter(camera=>camera.aviaryId===aviaryId),{corners}])!;
    if(overlaps(areaCorners,areas,aviaryId)){setMessage('A imagem ocuparia a área de outro aviário.');return;}
    const before=snapshot();setBusy(true);setMessage('');
    try {
      const associated=await associateCameraSource(availableSource.id,aviaryId);
      const record=associated.camera;
      const camera:Camera={id:record.id,aviaryId,name:record.name || `Câmera ${record.id}`,
        corners,width:source?.width ?? 1280,height:source?.height ?? 1080,source:source?.id ?? '',sourceApplied:false};
      setCameras(current=>[...current,camera]);setSelected(camera.id);setDirty(true);
      setAreas(current=>current.map(area=>area.id===aviaryId ? {...area,corners:areaCorners} : area));
      setAvailable(current=>current.filter(item=>item.id!==availableSource.id));setMode('edit');
      if(recordHistory)saveUndo(before,{kind:'camera',id:camera.id,sourceId:availableSource.id,present:false});
    }catch(error){setMessage(error instanceof Error ? error.message : 'Não foi possível adicionar a câmera.');}
    finally{setBusy(false);}
  }
  async function removeCamera(id:number) {
    if(busy)return;
    const before=snapshot();setBusy(true);setMessage('');
    try{
      const {source}=await unassignCamera(id);
      const removed=cameras.find(camera=>camera.id===id);
      const remaining=removed ? cameraBounds(cameras.filter(camera=>camera.aviaryId===removed.aviaryId && camera.id!==id)) : null;
      setCameras(current=>current.filter(camera=>camera.id!==id));
      if(removed && remaining){setAreas(current=>current.map(area=>area.id===removed.aviaryId ? {...area,corners:remaining} : area));setDirty(true);}
      setSelected(current=>current===id ? null : current);saveUndo(before,{kind:'camera',id,sourceId:source.id,present:true});
      const refreshed=await listAvailableCameraSources().catch(()=>[source]);
      setAvailable(refreshed);
    }catch(error){setMessage(error instanceof Error ? error.message : 'Não foi possível retirar a câmera do aviário.');}
    finally{setBusy(false);}
  }
  async function removeAviary(id:number) {
    if(busy)return;
    const before=snapshot();setBusy(true);setMessage('');
    try {
      await setAviaryMapVisibility(id,false);
      setGroups(current=>current.filter(group=>group.aviary.id!==id));
      setAreas(current=>current.filter(area=>area.id!==id));setCameras(current=>current.filter(camera=>camera.aviaryId!==id));
      setSelected(null);setDirty(true);saveUndo(before,{kind:'aviary',id,present:true});
      setAvailable(await listAvailableCameraSources().catch(()=>available));
    }catch(error){setMessage(error instanceof Error ? error.message : 'Não foi possível retirar o aviário.');}
    finally{setBusy(false);}
  }
  async function apply() {
    if(examples && cameras.some(camera=>!camera.source)){setMessage('Escolha uma imagem para cada câmera.');return;}
    setBusy(true);setMessage('Salvando as posições e atualizando o mapa…');
    const global=frame([...cameras,...areas]);
    try {
      for(const group of groups) {
        const list=cameras.filter(camera=>camera.aviaryId===group.aviary.id);
        const area=areas.find(item=>item.id===group.aviary.id);
        const plan={aviary_id:group.aviary.id,length_m:100,width_m:56.25,columns:100,rows:56,window_seconds:15,
          ...(area ? {area:area.corners.map(point=>{const [x,y]=relative(point,global);return [Number(x.toFixed(4)),Number(((100-y)*.5625).toFixed(4))];})} : {}),
          cameras:list.map(camera=>({camera_id:camera.id,calibracao_id:calibration,largura_px:camera.width,altura_px:camera.height,
            image:[[0,0],[camera.width,0],[camera.width,camera.height],[0,camera.height]],
            plane:camera.corners.map(point=>{const [x,y]=relative(point,global);return [Number(x.toFixed(4)),Number(((100-y)*.5625).toFixed(4))];})}))};
        if(examples && list.length) {
          const response=await fetch(`/api/bench/aviaries/${group.aviary.id}/apply`,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({configuration:{aviaries:[plan]},sources:list.map(camera=>({camera_id:camera.id,source:camera.source}))})});
          if(!response.ok){const data=await response.json().catch(()=>null) as {error?:string}|null;throw new Error(data?.error || `Não foi possível aplicar ${group.aviary.name}.`);}
        } else await writeJson(`/aviaries/${group.aviary.id}/map-configuration`,plan,'PUT');
      }
      const normalise=(entry:LayoutSnapshot):LayoutSnapshot=>({
        ...entry,cameras:entry.cameras.map(camera=>({...camera,corners:camera.corners.map(point=>relative(point,global))})),
        areas:entry.areas.map(area=>({...area,corners:area.corners.map(point=>relative(point,global))})),dirty:true,
      });
      if(await load()){setUndoStack(undoStack.map(normalise));setRedoStack(redoStack.map(normalise));setMode('map');}
    }catch(error){setMessage(error instanceof Error ? `${error.message} Os demais aviários podem já ter sido salvos.` : 'Não foi possível salvar o mapa.');}
    finally{setBusy(false);}
  }
  return <div className={styles.page}>
    <h1>Mapa do aviário</h1>
    <section className={styles.card} aria-label="Área observada">
      {loading ? <p role="status">Carregando o mapa…</p> : <>
      <div inert={busy} aria-busy={busy}>
      <div className={`${styles.workspace} ${expanded ? styles.expanded : ''}`}>
        {sidebarOpen && <aside ref={incoming} className={`${styles.incoming} ${draggingCamera ? styles.dropTarget : ''} ${ghost ? styles.sourceDragging : ''}`} aria-label="Câmeras disponíveis" onPointerDown={event=>event.stopPropagation()}><div className={styles.sidebarHead}><strong>{draggingCamera ? 'Solte aqui para retirar' : 'Câmeras disponíveis'}</strong><button type="button" aria-label="Fechar câmeras disponíveis" onClick={()=>setSidebarOpen(false)}>×</button></div><div className={styles.incomingList}>{available.map(source=>{
          const sourceId=source.origin==='example' && source.source_key.startsWith('example:') ? source.source_key.slice(8) : '';
          const open=infoSource===source.id,device=raspberries.find(item=>item.id===source.raspberry_id);
          return <div key={source.id} className={styles.sourceItem}><div className={styles.incomingCamera} role="button" tabIndex={0} aria-expanded={open} aria-label={`${source.label}, ver informações ou arrastar`} onClick={event=>{if(event.detail===0)setInfoSource(open ? null : source.id);}} onKeyDown={event=>{if(event.key==='Enter' || event.key===' '){event.preventDefault();setInfoSource(open ? null : source.id);}}} onPointerDown={event=>{
            if(busy || event.button>0)return;event.preventDefault();event.stopPropagation();sourceDrag.current={source,pointer:event.pointerId,startX:event.clientX,startY:event.clientY,moved:false};event.currentTarget.setPointerCapture(event.pointerId);
          }} onPointerMove={move} onPointerUp={endPointer} onPointerCancel={endPointer} onLostPointerCapture={endPointer}>
            {examples && sourceId ? <img src={`/api/bench/source-image/${encodeURIComponent(sourceId)}`} alt="" draggable={false}/> : <div className={styles.incomingPlaceholder}>Câmera</div>}<span>{source.label}</span><span aria-hidden="true" className={styles.chevron}>{open ? '⌃' : '⌄'}</span>
          </div>{open && <div className={styles.sourceDetails}>
            {examples && sourceId && <img src={`/api/bench/source-image/${encodeURIComponent(sourceId)}`} alt={`Vista de ${source.label}`}/>}
            <dl><dt>Origem</dt><dd>{source.origin==='example' ? 'Exemplo' : 'Dispositivo'}</dd>
            <dt>Dispositivo</dt><dd>{device?.name || `Dispositivo ${source.raspberry_id}`}</dd>
            <dt>Identificador</dt><dd>{source.source_key}</dd>
            {source.origin==='device' && source.last_seen && !Number.isNaN(Date.parse(source.last_seen)) && <><dt>Última comunicação</dt><dd>{new Date(source.last_seen).toLocaleString('pt-BR')}</dd></>}</dl>
            <label>Associar ao aviário <select value="" onChange={event=>{const area=areas.find(item=>item.id===Number(event.target.value));if(!area)return;
              const center:Point=[(area.corners[0][0]+area.corners[2][0])/2,(area.corners[0][1]+area.corners[2][1])/2];setInfoSource(null);void addCamera(source,area.id,center);
            }}><option value="">Selecione</option>{groups.map(group=><option key={group.aviary.id} value={group.aviary.id}>{group.aviary.name}</option>)}</select></label>
          </div>}</div>;
        })}{!available.length && <span className={styles.noSources}>Nenhuma câmera disponível no momento</span>}</div></aside>}
      <div ref={stage} className={`${styles.stage} ${panning ? styles.panning : ''}`} tabIndex={0} role="region" aria-label="Quadro do mapa" aria-description="No modo de organização, pressione N para criar um aviário pelo teclado."
        onPointerDownCapture={touchStart}
        onPointerDown={event=>{
          if(busy || draftArea || touches.current.size>1 || event.button>1)return;
          const navigate=mode==='map' || event.button===1 || spaceHeld.current;
          if(!navigate && event.target!==event.currentTarget)return;
          if(!navigate){
            event.preventDefault();const point=coords(event),existing=areas.find(area=>contains(area,point));
            if(existing)startArea(event,existing);
            else drawing.current={pointer:event.pointerId,start:point,clientX:event.clientX,clientY:event.clientY};
            stage.current?.setPointerCapture(event.pointerId);return;
          }
          event.preventDefault();pan.current={pointer:event.pointerId,clientX:event.clientX,clientY:event.clientY,view,moved:false};
          setPanning(true);stage.current?.setPointerCapture(event.pointerId);
        }} onPointerMove={move} onPointerUp={endPointer} onPointerCancel={endPointer} onLostPointerCapture={endPointer}
        onKeyDown={event=>{if(event.key==='Escape' && expanded){event.preventDefault();setExpanded(false);return;}if(event.target!==event.currentTarget)return;
          if(event.key.toLowerCase()==='n' && mode==='edit' && !draftArea){
            event.preventDefault();let free:Point[] | null=null;
            for(let row=0;row<5 && !free;row++)for(let col=0;col<5 && !free;col++){
              const left=screen.x+screen.width*(.04+col*.19),top=screen.y+screen.height*(.04+row*.19);
              const candidate=rectangle([left,top],[left+screen.width*.16,top+screen.height*.16]);if(!overlaps(candidate,areas))free=candidate;
            }
            if(!free){setMessage('Reduza o zoom para encontrar um espaço vazio para o novo aviário.');return;}
            setDraftArea(free);setAviaryName(`Aviário ${Math.max(0,...groups.map(group=>group.aviary.number))+1}`);setMessage('');return;
          }
          if(event.key==='+' || event.key==='='){event.preventDefault();zoomAt(1.25);return;}if(event.key==='-'){event.preventDefault();zoomAt(1/1.25);return;}if(event.key==='0'){event.preventDefault();setView(fitToScreen(cameras,size,areas));return;}
          const dx=Number(event.key==='ArrowRight')-Number(event.key==='ArrowLeft'),dy=Number(event.key==='ArrowDown')-Number(event.key==='ArrowUp');
          if(dx||dy){event.preventDefault();setView(current=>({...current,x:current.x+dx*screen.width*.1,y:current.y+dy*screen.height*.1}));}}}>
        <div ref={toolbar} data-map-controls className={styles.mapToolbar} onPointerDown={event=>event.stopPropagation()}>
          <button type="button" className={styles.sidebarToggle} aria-expanded={sidebarOpen} onClick={()=>setSidebarOpen(value=>!value)}>Câmeras ({available.length})</button>
          <button type="button" className={styles.editToggle} aria-label="Organizar câmeras e aviários" aria-pressed={mode==='edit'} title={mode==='edit' ? 'Sair da edição' : 'Editar mapa'} onClick={()=>{if(mode==='edit' && dirty){setMessage('Aplique as posições para atualizar o mapa.');return;}setOpenMapMenu(null);setDraftArea(null);setMessage('');setMode(mode==='edit' ? 'map' : 'edit');}}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z"/></svg>
          </button>
          {mode==='map' && <><button type="button" className={styles.mapIcon} aria-label="Visualizações do mapa" aria-expanded={openMapMenu==='view'} aria-controls="map-view-menu" title="Visualizações do mapa" onClick={()=>setOpenMapMenu(current=>current==='view' ? null : 'view')}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.7"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1" fill="currentColor"/></svg>
          </button><button type="button" className={styles.mapIcon} aria-label="Opções de camadas" aria-expanded={openMapMenu==='layers'} aria-controls="map-layers-menu" title="Opções de camadas" onClick={()=>setOpenMapMenu(current=>current==='layers' ? null : 'layers')}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/></svg>
          </button>
          {openMapMenu==='view' && <div id="map-view-menu" className={styles.mapMenu} role="group" aria-label="Visualizações do mapa"><strong>Visualizações</strong>
            <label className={styles.viewOption}><input type="checkbox" checked={showDistribution} onChange={event=>setShowDistribution(event.target.checked)}/> Distribuição das aves</label>
            <label className={styles.viewOption}><input type="checkbox" checked={coverage} onChange={event=>setCoverage(event.target.checked)}/> Cobertura das câmeras</label>
          </div>}
          {openMapMenu==='layers' && <div id="map-layers-menu" className={`${styles.mapMenu} ${styles.layerMenu}`}><strong>Camadas</strong><label><input type="checkbox" checked={showImages} onChange={event=>setShowImages(event.target.checked)}/> Imagens das câmeras</label>
            <label className={styles.opacityControl}>Imagens <input aria-label="Intensidade das imagens" type="range" min="0" max="100" value={imageIntensity} onChange={event=>setImageIntensity(Number(event.target.value))}/> <span>{imageIntensity}%</span></label>
            <label className={styles.opacityControl}>Distribuição <input aria-label="Intensidade da distribuição" type="range" min="0" max="100" value={intensity} onChange={event=>setIntensity(Number(event.target.value))}/> <span>{intensity}%</span></label>
            <label className={styles.opacityControl}>Cobertura <input aria-label="Intensidade da cobertura" type="range" min="0" max="100" value={coverageIntensity} onChange={event=>setCoverageIntensity(Number(event.target.value))}/> <span>{coverageIntensity}%</span></label>
          </div>}</>}
          {mode==='edit' && <div className={styles.historyControls} role="group" aria-label="Histórico de ajustes"><button type="button" aria-label="Desfazer ajuste" title="Desfazer (Ctrl+Z)" disabled={!undoStack.length || busy} onClick={undo}>↶</button><button type="button" aria-label="Refazer ajuste" title="Refazer (Ctrl+Shift+Z)" disabled={!redoStack.length || busy} onClick={redo}>↷</button></div>}
          {mode==='edit' && chosen && <span className={styles.editHint}>↘ Tamanho · cantos: perspectiva</span>}
          {mode==='edit' && dirty && <button type="button" className={styles.applyMap} disabled={busy || !groups.length} onClick={()=>void apply()}>Aplicar no mapa</button>}
        </div>
        <button data-map-controls type="button" className={styles.fullscreen} aria-label={expanded ? 'Sair da tela cheia' : 'Abrir mapa em tela cheia'} title={expanded ? 'Sair da tela cheia' : 'Tela cheia'} onPointerDown={event=>event.stopPropagation()} onClick={()=>setExpanded(value=>!value)}>{expanded ? '⤢' : '⛶'}</button>
        {draftArea && (()=>{const [left,top]=onScreen(draftArea[0],screen),[right,bottom]=onScreen(draftArea[2],screen);return <div className={`${styles.draftArea} ${overlaps(draftArea,areas) ? styles.draftInvalid : ''}`} style={{left:left+'%',top:top+'%',width:(right-left)+'%',height:(bottom-top)+'%'}}/>;})()}
        {draftArea && !drawing.current && <form data-map-controls className={styles.areaForm} onPointerDown={event=>event.stopPropagation()} onSubmit={addAviary}>
          <strong>Novo aviário</strong><label>Nome<input autoFocus required value={aviaryName} onChange={event=>setAviaryName(event.target.value)}/></label>
          <label>Tipo<select value={aviaryType} onChange={event=>setAviaryType(event.target.value as 'rearing'|'normal')}><option value="rearing">Recria</option><option value="normal">Normal</option></select></label>
          <div><button type="button" onClick={()=>setDraftArea(null)}>Cancelar</button><button type="submit" disabled={busy || !aviaryName.trim()}>Criar</button></div>
        </form>}
        {areas.map(area=>{const [left,top]=onScreen(area.corners[0],screen),[right,bottom]=onScreen(area.corners[2],screen);return <div key={area.id} className={styles.aviaryArea} style={{left:left+'%',top:top+'%',width:(right-left)+'%',height:(bottom-top)+'%'}}/>;})}
        {cameras.map(camera=>{
          const group=groups.find(item=>item.aviary.id===camera.aviaryId);
          const image=examples && camera.source ? (mode==='edit' || !camera.sourceApplied ? `/api/bench/source-image/${encodeURIComponent(camera.source)}` : `/api/bench/aviaries/${camera.aviaryId}/view/${camera.id}?capture=${encodeURIComponent(group?.capture.captured_at ?? '')}`) : '';
          return <div key={camera.id} className={styles.camera} role={mode==='edit' ? 'button' : undefined} tabIndex={mode==='edit' ? 0 : undefined}
            aria-label={`${group?.aviary.name}, ${camera.name}`} onKeyDown={event=>{if(event.key==='Enter' || event.key===' '){event.preventDefault();setSelected(camera.id);return;}const dx=Number(event.key==='ArrowRight')-Number(event.key==='ArrowLeft'),dy=Number(event.key==='ArrowDown')-Number(event.key==='ArrowUp');if(!dx&&!dy)return;event.preventDefault();const step=event.shiftKey?1:.25;const corners:Point[]=camera.corners.map(([x,y])=>[x+step*dx,y+step*dy]);saveUndo(snapshot());update(camera.id,{corners});}}
            onPointerDown={event=>start(event,camera,null)} style={{transform:projectiveTransform(camera.corners.map(point=>onScreen(point,screen)),size.width,size.height),
              zIndex:mode==='edit' && chosen?.id===camera.id ? 2 : 1,opacity:mode==='edit' ? .8 : showImages ? imageIntensity/100 : 0}}>
            {image ? <img src={image} alt="" draggable={false}/> : <div className={styles.placeholder}>{camera.name}</div>}
          </div>;
        })}
        {mode==='map' && coverage && <CameraCoverage cameras={cameras} groups={groups} view={screen} opacity={coverageIntensity/100}/>}
        {mode==='map' && showDistribution && groups.filter(group=>group.capture.columns>0 && group.capture.rows>0).map(group=><Heat key={group.aviary.id} capture={group.capture} view={screen} opacity={intensity/100}/>)}
        {groups.map(group=>{const area=areas.find(item=>item.id===group.aviary.id);if(!area)return null;const [x,y]=onScreen(area.corners[0],screen);return <div className={styles.areaLabel} key={group.aviary.id} style={{left:x+'%',top:y+'%'}}><button type="button" tabIndex={mode==='edit' ? 0 : -1} aria-label={`Mover ${group.aviary.name}`} onPointerDown={event=>{
          if(mode!=='edit' || busy || event.button>0 || spaceHeld.current || touches.current.size>1)return;event.preventDefault();event.stopPropagation();startArea(event,area);
        }} onKeyDown={event=>{
          const dx=Number(event.key==='ArrowRight')-Number(event.key==='ArrowLeft'),dy=Number(event.key==='ArrowDown')-Number(event.key==='ArrowUp');if(!dx&&!dy || mode!=='edit')return;event.preventDefault();
          const corners:Point[]=area.corners.map(([px,py])=>[px+dx,py+dy]);if(overlaps(corners,areas,area.id)){setMessage('O aviário não pode ocupar a área de outro aviário.');return;}
          saveUndo(snapshot());setAreas(current=>current.map(item=>item.id===area.id ? {...item,corners} : item));setCameras(current=>current.map(camera=>camera.aviaryId===area.id ? {...camera,corners:camera.corners.map(([px,py])=>[px+dx,py+dy])} : camera));setDirty(true);setMessage('');
        }}>{group.aviary.name}</button>{mode==='edit' && <button type="button" className={styles.aviaryRemove} title={`Retirar ${group.aviary.name} do mapa`} aria-label={`Retirar ${group.aviary.name} do mapa`} onPointerDown={event=>event.stopPropagation()} onClick={()=>setPendingAviaryRemoval(area.id)}>×</button>}</div>;})}
        {mode==='edit' && areas.flatMap(area=>area.corners.map((point,index)=>{const [x,y]=onScreen(point,screen);const name=groups.find(group=>group.aviary.id===area.id)?.aviary.name;return <button key={`${area.id}-${index}`} type="button" className={styles.areaHandle} style={{left:x+'%',top:y+'%'}} aria-label={`Ajustar área de ${name}, canto ${index+1}`} onPointerDown={event=>{if(busy || touches.current.size>1)return;event.preventDefault();event.stopPropagation();startGesture();areaDrag.current={id:area.id,corner:index,pointer:event.pointerId,original:area.corners.map(point=>[...point] as Point),wasDirty:dirty};stage.current?.setPointerCapture(event.pointerId);}} onKeyDown={event=>{
          const dx=Number(event.key==='ArrowRight')-Number(event.key==='ArrowLeft'),dy=Number(event.key==='ArrowDown')-Number(event.key==='ArrowUp');if(!dx&&!dy)return;event.preventDefault();
          const p:Point=[point[0]+dx,point[1]+dy],opposite=area.corners[(index+2)%4],left=Math.min(p[0],opposite[0]),right=Math.max(p[0],opposite[0]),top=Math.min(p[1],opposite[1]),bottom=Math.max(p[1],opposite[1]);
          const corners:Point[]=[[left,top],[right,top],[right,bottom],[left,bottom]];
          if(right-left>=2 && bottom-top>=2 && !overlaps(corners,areas,area.id)){saveUndo(snapshot());setAreas(current=>current.map(item=>item.id===area.id ? {...item,corners} : item));setDirty(true);}
        }}/>;}))}
        {mode==='edit' && chosen && <><svg className={styles.outline} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polygon points={chosen.corners.map(point=>onScreen(point,screen).join(',')).join(' ')} fill="none" stroke="white" strokeWidth=".4" vectorEffect="non-scaling-stroke"/></svg>
          {(()=>{const [x,y]=onScreen(chosen.corners[1],screen);return <button type="button" className={styles.removeHandle} style={{left:x+'%',top:y+'%'}} aria-label={`Retirar ${chosen.name} do aviário`} onPointerDown={event=>event.stopPropagation()} onClick={()=>setPendingRemoval(chosen.id)}>×</button>;})()}
          {(()=>{const center:Point=[chosen.corners.reduce((n,p)=>n+p[0],0)/4,chosen.corners.reduce((n,p)=>n+p[1],0)/4];
            const top:Point=[(chosen.corners[0][0]+chosen.corners[1][0])/2,(chosen.corners[0][1]+chosen.corners[1][1])/2];
            const c=onScreen(center,screen),t=onScreen(top,screen),dx=(t[0]-c[0])*size.width/100,dy=(t[1]-c[1])*size.height/100,len=Math.max(1,Math.hypot(dx,dy));
            const x=t[0]+dx/len*28/size.width*100,y=t[1]+dy/len*28/size.height*100;
            return <button type="button" className={styles.rotateHandle} style={{left:x+'%',top:y+'%'}} aria-label={`Girar ${chosen.name}`} onPointerDown={event=>{
              if(busy || touches.current.size>1)return;event.preventDefault();event.stopPropagation();startGesture();const p=coords(event);
              rotation.current={id:chosen.id,pointer:event.pointerId,center,angle:Math.atan2((p[1]-center[1])*size.height/screen.height,(p[0]-center[0])*size.width/screen.width),original:chosen.corners.map(point=>[...point] as Point),wasDirty:dirty};
              stage.current?.setPointerCapture(event.pointerId);
            }} onKeyDown={event=>{if(event.key==='ArrowLeft' || event.key==='ArrowRight'){event.preventDefault();adjust('rotate',event.key==='ArrowLeft' ? -5 : 5);}}}>↻</button>;})()}
          {(()=>{const center:Point=[chosen.corners.reduce((n,p)=>n+p[0],0)/4,chosen.corners.reduce((n,p)=>n+p[1],0)/4];
            const bottom:Point=[(chosen.corners[2][0]+chosen.corners[3][0])/2,(chosen.corners[2][1]+chosen.corners[3][1])/2];
            const c=onScreen(center,screen),b=onScreen(bottom,screen),dx=(b[0]-c[0])*size.width/100,dy=(b[1]-c[1])*size.height/100,len=Math.max(1,Math.hypot(dx,dy));
            const x=b[0]-dx/len*18/size.width*100,y=b[1]-dy/len*18/size.height*100;
            return <button type="button" className={styles.scaleHandle} style={{left:x+'%',top:y+'%'}} title="Aumentar ou reduzir proporcionalmente" aria-label={`Redimensionar proporcionalmente ${chosen.name}`} onPointerDown={event=>{
              if(busy || touches.current.size>1)return;event.preventDefault();event.stopPropagation();startGesture();const p=coords(event);
              scaling.current={id:chosen.id,pointer:event.pointerId,center,distance:Math.max(1,Math.hypot((p[0]-center[0])*size.width/screen.width,(p[1]-center[1])*size.height/screen.height)),original:chosen.corners.map(point=>[...point] as Point),wasDirty:dirty};
              stage.current?.setPointerCapture(event.pointerId);
            }} onKeyDown={event=>{if(event.key==='ArrowUp' || event.key==='ArrowDown'){event.preventDefault();adjust('scale',event.key==='ArrowUp' ? 1.1 : 1/1.1);}}}>↘</button>;})()}
          {chosen.corners.map((point,index)=>{const [x,y]=onScreen(point,screen);return <button key={index} type="button" className={styles.handle} style={{left:x+'%',top:y+'%'}} title="Deformar perspectiva" aria-label={`Deformar canto ${index+1} de ${chosen.name}`} onPointerDown={event=>start(event,chosen,index)} onKeyDown={event=>{
            const dx=Number(event.key==='ArrowRight')-Number(event.key==='ArrowLeft'),dy=Number(event.key==='ArrowDown')-Number(event.key==='ArrowUp');if(!dx&&!dy)return;event.preventDefault();const step=event.shiftKey?1:.25;
            const corners:Point[]=chosen.corners.map((p,i)=>i===index ? [p[0]+dx*step,p[1]+dy*step] : p);if(convex(corners)){saveUndo(snapshot());update(chosen.id,{corners});}
          }}/>;})}</>}
        {!groups.length && <p className={styles.empty}>{mode==='edit' ? 'Arraste uma câmera para o mapa ou desenhe um aviário em uma área vazia.' : 'Use o ícone de edição para criar um aviário no mapa.'}</p>}
      </div>
      {pendingRemoval!==null && <div data-map-controls className={styles.confirmOverlay} onPointerDown={event=>event.stopPropagation()} onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();setPendingRemoval(null);}}}>
        <div role="dialog" aria-modal="true" aria-labelledby="remove-camera-title" aria-describedby="remove-camera-detail" className={styles.confirmCard}>
          <strong id="remove-camera-title">Retirar câmera do aviário?</strong>
          <p id="remove-camera-detail">{cameras.find(camera=>camera.id===pendingRemoval)?.name || 'A câmera'} voltará para a lista de câmeras disponíveis.</p>
          <div><button type="button" autoFocus onClick={()=>setPendingRemoval(null)}>Cancelar</button><button type="button" onClick={()=>{const id=pendingRemoval;setPendingRemoval(null);void removeCamera(id);}}>Retirar câmera</button></div>
        </div>
      </div>}
      {pendingAviary && <div data-map-controls className={styles.confirmOverlay} onPointerDown={event=>event.stopPropagation()} onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();setPendingAviary(null);}}}>
        <div role="dialog" aria-modal="true" aria-labelledby="create-aviary-title" aria-describedby="create-aviary-detail" className={styles.confirmCard}>
          <strong id="create-aviary-title">Criar aviário com esta câmera?</strong>
          <p id="create-aviary-detail">{pendingAviary.source.label} será adicionada ao Aviário {Math.max(0,...groups.map(group=>group.aviary.number))+1}.</p>
          <label>Tipo do aviário <select value={newAviaryType} onChange={event=>setNewAviaryType(event.target.value as 'rearing'|'normal')}><option value="rearing">Recria</option><option value="normal">Normal</option></select></label>
          <div><button type="button" autoFocus onClick={()=>setPendingAviary(null)}>Cancelar</button><button type="button" onClick={()=>{const {source,point}=pendingAviary;setPendingAviary(null);void addAviaryFromSource(source,point,newAviaryType);}}>Criar aviário</button></div>
        </div>
      </div>}
      {pendingAviaryRemoval!==null && <div data-map-controls className={styles.confirmOverlay} onPointerDown={event=>event.stopPropagation()} onKeyDown={event=>{if(event.key==='Escape'){event.stopPropagation();setPendingAviaryRemoval(null);}}}>
        <div role="dialog" aria-modal="true" aria-labelledby="remove-aviary-title" aria-describedby="remove-aviary-detail" className={styles.confirmCard}>
          <strong id="remove-aviary-title">Retirar aviário do mapa?</strong>
          <p id="remove-aviary-detail">As câmeras voltarão para a lista de disponíveis. O histórico do aviário será preservado.</p>
          <div><button type="button" autoFocus onClick={()=>setPendingAviaryRemoval(null)}>Cancelar</button><button type="button" onClick={()=>{const id=pendingAviaryRemoval;setPendingAviaryRemoval(null);void removeAviary(id);}}>Retirar aviário</button></div>
        </div>
      </div>}
      </div>
      {ghost && <div className={styles.ghost} style={{left:ghost.x,top:ghost.y,width:Math.max(48,30/screen.width*size.width)}}>{examples && ghost.source.source_key.startsWith('example:') && <img src={`/api/bench/source-image/${encodeURIComponent(ghost.source.source_key.slice(8))}`} alt=""/>}<span>{ghost.source.label}</span></div>}
      <div className={styles.footer}><span>{mode==='edit' ? chosen ? '↘ redimensiona a imagem; os cantos deformam a perspectiva.' : 'Desenhe em espaço vazio; arraste uma área para mover o aviário. Para mover o mapa, use espaço + arraste ou dois dedos.' : 'Arraste para mover o mapa; use a roda do mouse ou pinça para ampliar.'}</span></div>
      </div>
      </>}
      {message && <p role="status" className={styles.message}>{message}</p>}
    </section>
  </div>;
}
