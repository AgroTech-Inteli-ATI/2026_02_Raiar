import {useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent, type PointerEvent} from 'react';
import styles from '../styles/camera-editor.module.css';
import {projectiveTransform} from './cameraGeometry';
import {getJson, writeJson} from '../services/apiClient';
import type {SpatialCamera} from '../services/spatialMap';

type Point = [number, number];
type Camera = {id: number; name: string; corners: Point[]; opacity: number; visible: boolean; width: number; height: number; source?: string};
type Draft = {cameras: Camera[]; selected: number};
type MockSource = {id:string; label:string; width:number; height:number};
const storagePrefix = 'raiar-camera-editor-draft-v1-' + (import.meta.env.VITE_BENCH_CALIBRATION_ID || 'generic');
const initialCameras: Camera[] = [
  {id: 1, name: 'Câmera 1', corners: [[8, 10], [62, 10], [62, 78], [8, 78]], opacity: .8, visible: true, width: 1672, height: 941},
  {id: 2, name: 'Câmera 2', corners: [[38, 20], [92, 20], [92, 88], [38, 88]], opacity: .7, visible: true, width: 1672, height: 941},
];
const cornerLabels = ['superior esquerdo', 'superior direito', 'inferior direito', 'inferior esquerdo'];
type View = {x: number; y: number; span: number};
const initialView: View = {x: 0, y: 0, span: 100};

// A área acompanha as imagens, mantendo a mesma proporção nos dois eixos.
function fitView(cameras: Camera[]): View {
  const points = cameras.flatMap(camera => camera.corners);
  const left = Math.min(0, ...points.map(p => p[0]));
  const right = Math.max(100, ...points.map(p => p[0]));
  const top = Math.min(0, ...points.map(p => p[1]));
  const bottom = Math.max(100, ...points.map(p => p[1]));
  if (left === 0 && right === 100 && top === 0 && bottom === 100) return initialView;
  const span = Math.max(right - left, bottom - top) * 1.1;
  return {x: (left + right - span) / 2, y: (top + bottom - span) / 2, span};
}
function inView([x, y]: Point, view: View): Point {
  return [(x - view.x) * 100 / view.span, (y - view.y) * 100 / view.span];
}

function convex(points: Point[]) {
  const crosses = points.map((a, i) => {
    const b = points[(i + 1) % 4], c = points[(i + 2) % 4];
    return (b[0]-a[0])*(c[1]-b[1]) - (b[1]-a[1])*(c[0]-b[0]);
  });
  return crosses.every(value => value > .1) || crosses.every(value => value < -.1);
}

function savedDraft(storageKey:string): Draft | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey) || 'null') as Draft | null;
    if (parsed && Array.isArray(parsed.cameras) &&
        parsed.cameras.every(c => c.corners?.length === 4 && c.corners.every(p =>
          Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) &&
          convex(c.corners) && Number.isFinite(c.opacity) && c.opacity >= 0 && c.opacity <= 1 &&
          Number.isFinite(c.width) && c.width > 0 && Number.isFinite(c.height) && c.height > 0)) return parsed;
  } catch { /* Rascunho inválido será substituído pelo inicial. */ }
  return null;
}

function loadDraft(storageKey:string, records:SpatialCamera[]): Draft {
  const saved = savedDraft(storageKey) ?? (storageKey.endsWith('-aviary-1') ? savedDraft(storagePrefix) : null);
  const cameras = records.map((record,index) => {
    const previous = saved?.cameras.find(camera=>camera.id===record.id);
    const template = initialCameras[index % initialCameras.length];
    return previous ? {...previous,name:record.name || `Câmera ${record.id}`} :
      {...template,id:record.id,name:record.name || `Câmera ${record.id}`,corners:template.corners.map(p=>[...p] as Point)};
  });
  return {cameras,selected:cameras.some(camera=>camera.id===saved?.selected) ? saved!.selected : cameras[0]?.id ?? 0};
}

export default function CameraEditor({aviaryId,cameraRecords,onApplied}: {aviaryId:number;cameraRecords:SpatialCamera[];onApplied?: () => void}) {
  const storageKey = storagePrefix + '-aviary-' + aviaryId;
  const [draft, setDraft] = useState<Draft>(()=>loadDraft(storageKey,cameraRecords));
  const [view, setView] = useState<View>(() => fitView(loadDraft(storageKey,cameraRecords).cameras));
  const [sizes, setSizes] = useState({width: 1000, height: 563});
  const [message, setMessage] = useState('');
  const [uploads, setUploads] = useState<Record<number, string>>({});
  const [sources, setSources] = useState<MockSource[]>([]);
  const [applying, setApplying] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{pointer: number; id: number; corner: number | null; start: Point; original: Point[]} | null>(null);
  const base = import.meta.env.VITE_BENCH_INDEPENDENT_VIEWS?.trim() || '';
  const mockSources = Boolean(import.meta.env.VITE_BENCH_MOCK_SOURCES);
  const selected = draft.cameras.find(c => c.id === draft.selected) ?? draft.cameras[0];

  useEffect(() => {
    const node = stage.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => setSizes({width: entry.contentRect.width, height: entry.contentRect.height}));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    // Um rascunho salvo representa o trabalho do usuário, inclusive após falha de conexão.
    if (savedDraft(storageKey)) return;
    let active = true;
    getJson<{length_m:number; width_m:number; cameras:{camera_id:number; plane:Point[]; largura_px:number; altura_px:number}[]} | null>(`/aviaries/${aviaryId}/map-configuration`)
      .then(plan => {
        if (!plan) return;
        if (!active || !plan.length_m || !plan.width_m) return;
        setView(initialView);
        setDraft(current => ({...current, cameras:current.cameras.map(camera => {
          const saved=plan.cameras.find(item => item.camera_id===camera.id);
          if (!saved || saved.plane.length!==4) return camera;
          const corners:Point[]=saved.plane.map(([x,y])=>[100*x/plan.length_m,100*(1-y/plan.width_m)]);
          return convex(corners) ? {...camera,corners,width:saved.largura_px,height:saved.altura_px} : camera;
        })}));
      }).catch(() => { if (active) setMessage('Não foi possível carregar o posicionamento aplicado.'); });
    return () => {active=false;};
  }, [base,aviaryId,storageKey]);

  useEffect(() => {
    if (!mockSources) return;
    let active = true;
    getJson<{sources:MockSource[];active:Record<string,string>}>(`/bench/aviaries/${aviaryId}/sources`).then(result => {
      if (!active) return;
      setSources(result.sources);
      setDraft(current => ({...current,cameras:current.cameras.map(camera => {
        const source=result.sources.find(item => item.id === camera.source) ??
          result.sources.find(item => item.id === result.active[String(camera.id)]) ?? result.sources[0];
        return source ? {...camera,source:source.id,width:source.width,height:source.height} : camera;
      })}));
    }).catch(() => { if (active) setMessage('Não foi possível carregar as imagens.'); });
    return () => {active=false;};
  }, [mockSources,aviaryId]);

  function update(id: number, change: Partial<Camera>) {
    setDraft(current => ({...current, cameras: current.cameras.map(camera => camera.id === id ? {...camera, ...change} : camera)}));
    setMessage('');
  }

  function coords(event: PointerEvent): Point {
    const box = stage.current!.getBoundingClientRect();
    return [view.x + (event.clientX-box.left)/box.width*view.span, view.y + (event.clientY-box.top)/box.height*view.span];
  }
  function start(event: PointerEvent, camera: Camera, corner: number | null) {
    event.preventDefault();
    setDraft(current => ({...current, selected: camera.id}));
    drag.current = {pointer: event.pointerId, id: camera.id, corner, start: coords(event), original: camera.corners.map(p => [...p] as Point)};
    stage.current?.setPointerCapture(event.pointerId);
  }
  function move(event: PointerEvent) {
    const operation = drag.current;
    if (!operation || operation.pointer !== event.pointerId) return;
    const current = coords(event);
    let points: Point[];
    if (operation.corner !== null) {
      points = operation.original.map((p,i) => i === operation.corner ? current : p);
    } else {
      const dx = current[0]-operation.start[0];
      const dy = current[1]-operation.start[1];
      points = operation.original.map(([x,y]) => [x+dx,y+dy]);
    }
    if (convex(points)) update(operation.id, {corners: points});
  }
  function keyboard(event: KeyboardEvent, camera: Camera, corner: number) {
    const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
    const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
    if (!dx && !dy) return;
    event.preventDefault();
    const step = event.shiftKey ? 1 : .25;
    const points: Point[] = camera.corners.map((p,i) => i === corner ? [p[0]+step*dx, p[1]+step*dy] : p);
    if (convex(points)) {
      update(camera.id,{corners:points});
      setView(fitView(draft.cameras.map(c => c.id === camera.id ? {...c, corners:points} : c)));
    }
  }
  function adjust(kind: 'rotate'|'scale', amount: number) {
    if (!selected) return;
    const center: Point = [selected.corners.reduce((n,p) => n+p[0],0)/4, selected.corners.reduce((n,p) => n+p[1],0)/4];
    // Rotação visual em pixels preserva o ângulo também em telas retangulares.
    const points: Point[] = selected.corners.map(([x,y]) => {
      const px=(x-center[0])*sizes.width/100, py=(y-center[1])*sizes.height/100;
      const angle=kind==='rotate' ? amount*Math.PI/180 : 0;
      const scale=kind==='scale' ? amount : 1;
      return [center[0]+scale*(px*Math.cos(angle)-py*Math.sin(angle))*100/sizes.width,
        center[1]+scale*(px*Math.sin(angle)+py*Math.cos(angle))*100/sizes.height];
    });
    if (convex(points)) {
      update(selected.id,{corners:points});
      setView(fitView(draft.cameras.map(c => c.id === selected.id ? {...c, corners:points} : c)));
    } else setMessage('Não foi possível aplicar esse ajuste à imagem.');
  }
  function upload(event: ChangeEvent<HTMLInputElement>) {
    if (!selected) return;
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/') || file.size > 15*1024*1024) {setMessage('Escolha uma imagem de até 15 MB.'); return;}
    const id=selected.id;
    const reader=new FileReader();
    reader.onload = () => {
      const url=String(reader.result);
      const image=new Image();
      image.onload=()=>{setUploads(current=>({...current,[id]:url})); update(id,{width:image.naturalWidth,height:image.naturalHeight});};
      image.onerror=()=>setMessage('Não foi possível abrir a imagem.');
      image.src=url;
    };
    reader.readAsDataURL(file);
    event.target.value='';
  }
  function saveDraft() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(draft));
      setMessage('Rascunho salvo neste navegador. As imagens carregadas precisam ser selecionadas novamente ao reabrir.');
    } catch {setMessage('Não foi possível salvar o rascunho neste navegador.');}
  }
  function makeConfig(calibration: (id: number) => string, visibleOnly: boolean) {
    const cameraList = draft.cameras.filter(c=>!visibleOnly || c.visible);
    const mapView = fitView(cameraList);
    const av = {aviary_id: aviaryId,length_m: 100,width_m: 56.25,columns: 100,rows: 56,window_seconds: 15,
      cameras: cameraList.map(c=>({camera_id:c.id,calibracao_id:calibration(c.id),
        largura_px:c.width,altura_px:c.height,image:[[0,0],[c.width,0],[c.width,c.height],[0,c.height]],
        plane:c.corners.map(point=>{const [x,y] = inView(point, mapView); return [Number(x.toFixed(4)),Number(((100-y) * 0.5625).toFixed(4))];})}))};
    return {aviaries:[av]};
  }
  function exportConfig() {
    const file=new Blob([JSON.stringify(makeConfig(id=>`rascunho-c${id}-v1`, true),null,2)],{type:'application/json'});
    const url=URL.createObjectURL(file), link=document.createElement('a');
    link.href=url; link.download='posicionamento-cameras-rascunho.json'; link.click(); URL.revokeObjectURL(url);
    setMessage('Arquivo de rascunho baixado. Confira os IDs e a calibração antes de aplicá-lo ao servidor.');
  }
  async function testOnMap() {
    if (mockSources && Object.keys(uploads).length) {
      setMessage('O teste do mapa usa somente as imagens originais da bancada. Restaure a página para usá-las.');
      return;
    }
    try { localStorage.setItem(storageKey, JSON.stringify(draft)); }
    catch { setMessage('Não foi possível salvar o rascunho neste navegador.'); return; }
    if (mockSources && draft.cameras.some(camera => !sources.some(source=>source.id===camera.source))) {
      setMessage('Escolha uma imagem para cada câmera.'); return;
    }
    setApplying(true);
    setMessage(mockSources ? 'Aplicando e analisando as imagens. Isso pode levar alguns segundos.' : 'Aplicando no mapa…');
    try {
      const config=makeConfig(()=> import.meta.env.VITE_BENCH_CALIBRATION_ID || 'ficticia-aproximada-v1', false);
      if (mockSources) {
        const response=await fetch(`/api/bench/aviaries/${aviaryId}/apply`, {
          method:'POST', headers:{'Content-Type':'application/json'},
          body:JSON.stringify({configuration:config,sources:draft.cameras.map(camera=>({camera_id:camera.id,source:camera.source}))}),
        });
        if (!response.ok) {
          const result=await response.json().catch(()=>null) as {error?:string} | null;
          throw new Error(result?.error || 'Não foi possível aplicar o posicionamento.');
        }
      } else await writeJson(`/aviaries/${aviaryId}/map-configuration`,config.aviaries[0],'PUT');
      onApplied?.();
    } catch (error) {
      setMessage(error instanceof TypeError
        ? 'Sem conexão com a prévia. O posicionamento foi salvo neste navegador; tente novamente quando a conexão voltar.'
        : error instanceof Error ? error.message : 'Não foi possível acessar a bancada.');
    } finally {setApplying(false);}
  }
  const images: Record<number,string> = Object.fromEntries(draft.cameras.map(camera => [camera.id,
    uploads[camera.id] || (mockSources && camera.source ? '/api/bench/source-image/'+encodeURIComponent(camera.source) : base ? base+'/'+camera.id : '')]));
  return <div className={styles.editor}>
    <section className={styles.workspace} aria-label="Posicionamento das câmeras">
      <div inert={applying} aria-busy={applying}>
      {selected && <>
      <div className={styles.toolbar}>
        <label className={styles.selector}>Câmera
          <select value={selected.id} onChange={event=>setDraft(current=>({...current,selected:Number(event.target.value)}))}>
            {draft.cameras.map(camera=><option key={camera.id} value={camera.id}>{camera.name}</option>)}
          </select>
        </label>
        {mockSources && <label className={`${styles.selector} ${styles.sourceSelector}`}>Imagem
          <select disabled={!sources.length || applying} value={selected.source || ''} onChange={event=>{
            const source=sources.find(item=>item.id===event.target.value);
            if (source) update(selected.id,{source:source.id,width:source.width,height:source.height});
          }}>
            {!selected.source && <option value="">Carregando imagens…</option>}
            {sources.map(source=><option key={source.id} value={source.id}>{source.label}</option>)}
          </select>
        </label>}
        <label className={styles.opacity}>Transparência <span>{Math.round((1-selected.opacity)*100)}%</span>
          <input type="range" min="0" max="100" value={Math.round((1-selected.opacity)*100)} onChange={event=>update(selected.id,{opacity:1-Number(event.target.value)/100})} />
        </label>
        <div className={styles.actions} role="group" aria-label={`Ajustes da ${selected.name}`}>
          <button type="button" onClick={()=>adjust('rotate',-5)} aria-label="Girar à esquerda" title="Girar à esquerda">↶</button>
          <button type="button" onClick={()=>adjust('rotate',5)} aria-label="Girar à direita" title="Girar à direita">↷</button>
          <button type="button" onClick={()=>adjust('scale',.9)} aria-label="Diminuir imagem" title="Diminuir imagem">−</button>
          <button type="button" onClick={()=>adjust('scale',1.1)} aria-label="Aumentar imagem" title="Aumentar imagem">+</button>
        </div>
        <label className={styles.visible}><input type="checkbox" checked={selected.visible} onChange={event=>update(selected.id,{visible:event.target.checked})} /> Mostrar</label>
      </div>
      <div className={styles.canvasHeading}>
        <div><strong>Área do aviário</strong><span>{selected.visible ? selected.name + ' selecionada' : selected.name + ' está oculta'}</span></div>
        {!mockSources && <label className={styles.upload}>Trocar imagem<input type="file" accept="image/*" onChange={upload}/></label>}
      </div>
        <div ref={stage} className={styles.stage} onPointerMove={move} onPointerUp={()=>{drag.current=null; setView(fitView(draft.cameras));}} onPointerCancel={()=>{drag.current=null; setView(fitView(draft.cameras));}}>
          {draft.cameras.filter(c=>c.visible).map(camera=><div className={styles.layer} key={camera.id}
            style={{transform:projectiveTransform(camera.corners.map(point=>inView(point,view)),sizes.width,sizes.height), opacity:camera.opacity, zIndex:selected.id===camera.id?2:1}}
            onPointerDown={event=>start(event,camera,null)}>
            {images[camera.id] ? <img src={images[camera.id]} alt="" draggable={false}/> : <div className={styles.placeholder}>Adicione a imagem da {camera.name}</div>}
          </div>)}
          {selected.visible && <svg className={styles.outline} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <polygon points={selected.corners.map(p=>inView(p,view).join(',')).join(' ')} fill="none" stroke="white" strokeWidth=".35" vectorEffect="non-scaling-stroke"/>
          </svg>}
          {selected.visible && selected.corners.map((point,index)=><button key={index} type="button" className={styles.handle}
            style={{left:inView(point,view)[0]+'%', top:inView(point,view)[1]+'%'}} aria-label={`Ajustar canto ${cornerLabels[index]} da ${selected.name}`}
            onPointerDown={event=>start(event,selected,index)} onKeyDown={event=>keyboard(event,selected,index)} />)}
        </div>
      <div className={styles.footer}>
        <div className={styles.footnote}>Arraste as imagens e ajuste os cantos para alinhar a área em comum.</div>
        {onApplied && <button type="button" className={styles.primary} disabled={applying || (mockSources && !sources.length)} onClick={testOnMap}>{applying ? 'Aplicando…' : 'Aplicar no mapa'}</button>}
        <details className={styles.more}><summary>Mais opções</summary><div className={styles.moreMenu}>
          <button type="button" onClick={()=>{setDraft(current=>({...current,cameras:current.cameras.map((camera,index)=>({...camera,corners:initialCameras[index%initialCameras.length].corners.map(p=>[...p] as Point)}))})); setView(initialView); setMessage('Posições restauradas.');}}>Restaurar posições</button>
          <button type="button" onClick={saveDraft}>Salvar rascunho</button>
          <button type="button" onClick={exportConfig}>Baixar configuração</button>
        </div></details>
      </div>
      </>}
      </div>
      <p role="status" className={styles.message}>{message}</p>
    </section>
  </div>;
}
