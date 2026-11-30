import {useCallback, useEffect, useRef, useState, type FormEvent} from 'react';
import {isApiConfigured} from '../services/apiClient';
import {listUnpositionedCameraSources, listConfiguredCameras, updateCameraDetails, updateCameraSource, type CameraHealth, type CameraSource, type ConfiguredCamera} from '../services/dashboardRepository';
import styles from '../styles/camera-settings.module.css';

const healthLabels:Record<CameraHealth|'unverified',string>={healthy:'Recebendo imagens',no_frames:'Sem imagens',node_unreachable:'Sem comunicação',unknown:'Não verificada',example:'Exemplo',unverified:'Sem conexão com a plataforma'};
const exampleImages=import.meta.env.VITE_BENCH_MOCK_SOURCES==='true';
const exampleHealth:Record<string,CameraHealth>={'recorte-1':'healthy','recorte-2':'no_frames','agrupadas':'healthy','dispersas':'node_unreachable','superior-1':'no_frames','superior-2':'healthy','perspectiva-1':'node_unreachable'};

function CameraImage({sourceKey,label,compact=false}:{sourceKey:string | null;label:string;compact?:boolean}) {
  const [failed,setFailed]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const sourceId=exampleImages && sourceKey?.startsWith('example:') ? sourceKey.slice(8) : '';
  const imageUrl=sourceId ? `/api/bench/source-image/${encodeURIComponent(sourceId)}` : '';
  return <div className={compact ? styles.thumbnail : styles.cameraImage}>
    {imageUrl && !failed ? <>
      <button type="button" className={styles.imageButton} aria-label={`Ampliar imagem de ${label}`} onClick={()=>dialog.current?.showModal()}>
        <img src={imageUrl} alt="" loading="lazy" onError={()=>setFailed(true)}/>
      </button>
      <dialog ref={dialog} className={styles.imageDialog} aria-label={`Imagem ampliada de ${label}`} onClick={event=>{if(event.target===event.currentTarget)dialog.current?.close();}}>
        <button type="button" className={styles.closeImage} aria-label="Fechar imagem" onClick={()=>dialog.current?.close()} autoFocus>×</button>
        <img src={imageUrl} alt={`Imagem de ${label}`}/>
      </dialog>
    </> :
      <div className={styles.imageUnavailable}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="m4 17 5-4 3 3 3-4 5 5"/></svg>{!compact && <span>Imagem indisponível</span>}</div>}
  </div>;
}

export default function CameraSettings({onSaved}:{onSaved:()=>void}) {
  const [cameras,setCameras]=useState<ConfiguredCamera[]>([]);
  const [available,setAvailable]=useState<CameraSource[]>([]);
  const [loading,setLoading]=useState(isApiConfigured);
  const [error,setError]=useState('');
  const [connectionLost,setConnectionLost]=useState(false);
  const [notice,setNotice]=useState('');
  const [editing,setEditing]=useState<{id:number;kind:'camera'|'source';field:'name'|'model'} | null>(null);
  const [draft,setDraft]=useState('');
  const [saving,setSaving]=useState(false);
  const [exampleConnected,setExampleConnected]=useState(true);
  const sequence=useRef(0);
  const mounted=useRef(false);

  const refresh=useCallback(async()=>{
    const request=++sequence.current;
    try {
      const [nextCameras,nextAvailable]=await Promise.all([listConfiguredCameras(),listUnpositionedCameraSources()]);
      if(!mounted.current || request!==sequence.current)return;
      setCameras(nextCameras);setAvailable(nextAvailable);setConnectionLost(false);setError('');
    }catch {
      if(mounted.current && request===sequence.current){setConnectionLost(true);setError('Não foi possível atualizar as câmeras. Verifique a conexão com o monitoramento.');}
    }finally {if(mounted.current && request===sequence.current)setLoading(false);}
  },[]);

  useEffect(()=>{
    mounted.current=true;
    if(isApiConfigured){void refresh();const timer=window.setInterval(()=>void refresh(),10000);return ()=>{mounted.current=false;sequence.current++;window.clearInterval(timer);};}
    return ()=>{mounted.current=false;sequence.current++;};
  },[refresh]);

  useEffect(()=>{
    if(!exampleImages)return;
    const timer=window.setInterval(()=>setExampleConnected(connected=>!connected),12000);
    return ()=>window.clearInterval(timer);
  },[]);

  function edit(id:number,kind:'camera'|'source',field:'name'|'model',value:string) {
    if(editing || saving)return;
    setEditing({id,kind,field});setDraft(value);setNotice('');setError('');
  }
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();if(editing===null || saving || (editing.field==='name' && !draft.trim()))return;
    const {id,kind,field}=editing,value=draft.trim();
    const item=kind==='camera' ? cameras.find(camera=>camera.id===id) : available.find(source=>source.id===id);
    if(!item)return;
    const original=field==='model' ? item.model ?? '' : 'label' in item ? item.label : item.name ?? `Câmera ${id}`;
    if(value===original){setEditing(null);return;}
    setSaving(true);setError('');setNotice('');
    try {
      const change=field==='name' ? {name:value} : {model:value || null};
      if(kind==='camera')await updateCameraDetails(id,change);
      else await updateCameraSource(id,change);
      if(!mounted.current)return;
      sequence.current++;
      if(kind==='camera')setCameras(current=>current.map(item=>item.id===id ? {...item,...change} : item));
      else setAvailable(current=>current.map(item=>item.id===id ? {...item,...(field==='name' ? {label:value} : {model:value || null})} : item));
      setEditing(null);setNotice('Alteração salva.');onSaved();void refresh();
    }catch(failure) {if(mounted.current)setError(failure instanceof Error ? failure.message : 'Não foi possível salvar a câmera.');}
    finally {if(mounted.current)setSaving(false);}
  }

  function editable(item:ConfiguredCamera | CameraSource,kind:'camera'|'source',field:'name'|'model') {
    const active=editing?.id===item.id && editing.kind===kind && editing.field===field;
    const name='label' in item ? item.label : item.name?.trim() || `Câmera ${item.id}`;
    const original=field==='name' ? name : item.model ?? '';
    const value=original || 'Adicionar modelo';
    const label=field==='name' ? 'Nome da câmera' : 'Modelo da câmera';
    if(active)return <form className={styles.inlineEdit} onSubmit={save}>
      <input autoFocus aria-label={label} required={field==='name'} maxLength={255} value={draft} disabled={saving}
        onChange={event=>setDraft(event.target.value)} onKeyDown={event=>{if(event.key==='Escape' && !saving){event.preventDefault();setEditing(null);}}}/>
      <small>{saving ? 'Salvando…' : 'Enter para salvar · Esc para cancelar'}</small>
    </form>;
    return <button type="button" className={`${styles.editable} ${field==='model' ? styles.model : ''}`} disabled={editing!==null || saving}
      aria-label={`Alterar ${field==='name' ? 'nome' : 'modelo'} de ${name}`} onClick={()=>edit(item.id,kind,field,original)}>
      <span>{value}</span><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z"/></svg>
    </button>;
  }

  function health(status:CameraHealth | undefined,origin:ConfiguredCamera['origin'],sourceKey:string | null) {
    const simulated=exampleImages && origin==='example';
    const exampleId=sourceKey?.replace(/^example:/,'') ?? '';
    const sample=simulated ? exampleId==='recorte-2' ? (exampleConnected ? 'healthy' : 'no_frames') : exampleHealth[exampleId] ?? 'healthy' : status ?? 'unknown';
    const value=connectionLost ? 'unverified' : sample;
    return <span className={styles.healthGroup}>
      <span className={`${styles.status} ${value==='healthy' ? styles.online : value==='no_frames' || value==='node_unreachable' || value==='unverified' ? styles.offline : ''}`}>
        <span className={styles.statusDot} aria-hidden="true"/>{healthLabels[value]}
      </span>
      {simulated && <span className={styles.exampleLabel}>Exemplo</span>}
    </span>;
  }

  return <div className={styles.page}>
    <header className={styles.heading}><div><h1>Câmeras</h1><p>Consulte as câmeras e ajuste suas informações.</p></div><a href="#mapa">Organizar no mapa</a></header>
    {!isApiConfigured && <p className={styles.message} role="status">Conecte o monitoramento para consultar as câmeras.</p>}
    {error && <p className={styles.error} role="alert">{error}</p>}
    {notice && <p className={styles.message} role="status">{notice}</p>}
    {loading ? <p className={styles.message} role="status">Carregando câmeras…</p> : isApiConfigured && <>
      <section aria-labelledby="configured-cameras"><div className={styles.sectionHead}><h2 id="configured-cameras">Câmeras no mapa</h2><span>{cameras.length}</span></div>
        {cameras.length===0 ? <p className={styles.empty}>Nenhuma câmera posicionada ainda.</p> : <div className={styles.grid}>{cameras.map(camera=><article key={camera.id} className={styles.card}>
          <CameraImage key={camera.source_key ?? `camera-${camera.id}`} sourceKey={camera.source_key} label={camera.name || `Câmera ${camera.id}`}/>
          <div className={styles.cardBody}><div className={styles.cardHead}><div><div className={styles.cameraTitle} role="heading" aria-level={3}>{editable(camera,'camera','name')}</div><p>{camera.aviary_name}</p></div>{health(camera.health_status,camera.origin,camera.source_key)}</div>
          <div className={styles.meta}>{editable(camera,'camera','model')}</div>
          <details className={styles.details}><summary>Informações da câmera</summary><dl><dt>Dispositivo</dt><dd>{camera.device_name}</dd><dt>Identificador da fonte</dt><dd>{camera.source_key || 'Não informado'}</dd>{camera.last_seen && camera.origin==='device' && <><dt>Última comunicação</dt><dd>{new Date(camera.last_seen).toLocaleString('pt-BR')}</dd></>}</dl></details></div>
        </article>)}</div>}
      </section>
      <section aria-labelledby="available-cameras" className={styles.availableSection}><div className={styles.sectionHead}><h2 id="available-cameras">Câmeras fora do mapa</h2><span>{available.length}</span></div>
        {available.length===0 ? <p className={styles.empty}>Nenhuma câmera fora do mapa.</p> : <ul className={styles.available}>{available.map(source=><li key={source.id}><CameraImage key={source.source_key} sourceKey={source.source_key} label={source.label} compact/><div className={styles.availableInfo}><div className={styles.availableName}>{editable(source,'source','name')}</div><div className={styles.availableModel}>{editable(source,'source','model')}</div><div className={styles.availableHealth}>{health(source.health_status,source.origin,source.source_key)}</div><details className={styles.availableDetails}><summary>Informações da câmera</summary><dl><dt>Identificador do dispositivo</dt><dd>{source.raspberry_id}</dd><dt>Identificador da fonte</dt><dd>{source.source_key}</dd>{source.last_seen && source.origin==='device' && <><dt>Última comunicação</dt><dd>{new Date(source.last_seen).toLocaleString('pt-BR')}</dd></>}</dl></details></div></li>)}</ul>}
      </section>
      <p className={styles.help}>O estado das câmeras é atualizado automaticamente. O posicionamento é ajustado no mapa.</p>
    </>}
  </div>;
}
