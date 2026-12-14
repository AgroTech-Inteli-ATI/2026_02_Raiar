import {useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent} from 'react';
import CameraEditor from './CameraEditor';
import {projectiveTransform, type Quad} from './cameraGeometry';
import {getJson} from '../services/apiClient';
import {formatCaptureTime, type SpatialCamera, type SpatialMap} from '../services/spatialMap';
import styles from '../styles/aviary-map.module.css';
import {drawPlan, hasGrid, readPoint, strongestPoint, type Layer, type Plan, type Point} from './mapGrid';

const limit = (value: number, maximum: number) => Math.max(0, Math.min(value, maximum));
function cameraCount(count: number) {
  return count === 0 ? 'Sem imagem' : count + (count === 1 ? ' câmera' : ' câmeras');
}

type BackgroundPlan = {length_m: number; width_m: number; cameras: {camera_id: number; plane: Quad}[]};

function ImageBackground({frameUrl, imageBase, plan, capture}: {
  frameUrl: string; imageBase: string; plan: BackgroundPlan | null; capture: Plan;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({width: 1, height: 1});
  useEffect(() => {
    if (!container.current) return;
    const observer = new ResizeObserver(([entry]) => setSize({width: entry.contentRect.width, height: entry.contentRect.height}));
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  const observed = new Set(capture.cameras.filter(camera => camera.status === 'observed').map(camera => camera.id));
  return <div className={styles.mapImageBase} ref={container} aria-hidden="true">
    {frameUrl && <img className={styles.mapFullImage} src={frameUrl} alt="" />}
    {imageBase && plan && plan.cameras.filter(camera => observed.has(camera.camera_id)).sort((a,b) => b.camera_id-a.camera_id).map(camera => {
      const corners: Quad = camera.plane.map(([x,y]) => [x / plan.length_m * 100, (1-y / plan.width_m) * 100]);
      const url=import.meta.env.VITE_BENCH_MOCK_SOURCES ? `/api/bench/aviaries/${capture.aviary_id}/view/${camera.camera_id}` : imageBase + '/' + camera.camera_id;
      return <img key={camera.camera_id} className={styles.mapImagePiece} src={url + '?capture=' + encodeURIComponent(capture.captured_at ?? '')} alt=""
        style={{transform:projectiveTransform(corners,size.width,size.height)}} />;
    })}
  </div>;
}

function MapPlan({capture, layer, point, onPoint, zoom, imageBase, frameUrl, backgroundPlan, intensity}: {
  capture: Plan; layer: Layer; point: Point | null; onPoint?: (p: Point) => void; zoom: number;
  imageBase: string; frameUrl: string; backgroundPlan: BackgroundPlan | null; intensity: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const hintId = useId();
  const length = capture.length_m;
  const width = capture.width_m;
  const center = {x: length / 2, y: width / 2};
  const portrait = () => window.matchMedia('(max-width: 550px)').matches;
  useEffect(() => {
    if (canvas.current) drawPlan(canvas.current, capture, layer);
  }, [capture, layer]);

  function pick(event: MouseEvent<HTMLButtonElement>) {
    if (!onPoint) return;
    if (event.detail === 0) {
      onPoint(point ?? strongestPoint(capture) ?? center);
      return;
    }
    const bounds = event.currentTarget.getBoundingClientRect();
    const u = limit((event.clientX - bounds.left) / bounds.width, 1);
    const v = limit((event.clientY - bounds.top) / bounds.height, 1);
    onPoint(portrait() ? {x: v * length, y: u * width} : {x: u * length, y: (1 - v) * width});
  }

  function move(event: KeyboardEvent<HTMLButtonElement>) {
    const horizontal = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
    const vertical = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
    if (!onPoint || (!horizontal && !vertical)) return;
    event.preventDefault();
    const rotated = portrait();
    const current = point ?? strongestPoint(capture) ?? center;
    onPoint({x: limit(current.x + (rotated ? vertical : horizontal), length), y: limit(current.y + (rotated ? horizontal : -vertical), width)});
  }

  const description = onPoint
    ? (layer === 'distribution' ? 'Consultar um ponto na distribuição das aves' : 'Consultar a cobertura em um ponto')
    : `${layer === 'distribution' ? 'Distribuição das aves' : 'Cobertura das câmeras'}, planta ampliada.`;
  const surface = <>
      {(frameUrl || (imageBase && backgroundPlan)) && <ImageBackground frameUrl={frameUrl} imageBase={imageBase} plan={backgroundPlan} capture={capture} />}
      <canvas className={styles.raster} ref={canvas} aria-hidden="true" style={{opacity: frameUrl || (imageBase && backgroundPlan) ? intensity : 1}} />
      {point && <span className={styles.pin} aria-hidden="true" style={{'--length': (point.x / length) * 100 + '%', '--width': (point.y / width) * 100 + '%'} as CSSProperties} />}
  </>;
  return <div className={styles.plan} style={{'--zoom': zoom, '--length-m': length, '--width-m': width} as CSSProperties}>
    {onPoint ? <button type="button" className={styles.plot} onClick={pick} onKeyDown={move}
      aria-label={description} aria-describedby={hintId}>{surface}</button>
      : <div className={styles.plot} role="img" aria-label={description}>{surface}</div>}
    {onPoint && <span className={styles.srOnly} id={hintId}>Use as setas para mover a seleção. A leitura do ponto aparece após o mapa.</span>}
  </div>;
}

function PlanPanel({capture, time, demo, onApplied}: {capture: Plan; time: string; demo: boolean; onApplied?: () => void}) {
  const [layer, setLayer] = useState<Layer>('distribution');
  const [point, setPoint] = useState<Point | null>(null);
  const [display, setDisplay] = useState<'map' | 'edit'>('map');
  const frameUrl = import.meta.env.VITE_BENCH_CAMERA_IMAGE?.trim() || '';
  const independentViews = import.meta.env.VITE_BENCH_INDEPENDENT_VIEWS?.trim() || '';
  const [backgroundPlan, setBackgroundPlan] = useState<BackgroundPlan | null>(null);
  const [background, setBackground] = useState(true);
  const [intensity, setIntensity] = useState(65);
  const [expanded, setExpanded] = useState(false);
  const [zoom, setZoom] = useState(1);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!independentViews) return;
    let active = true;
    const configPath=import.meta.env.VITE_BENCH_MOCK_SOURCES ? `/bench/aviaries/${capture.aviary_id}/calibration` : '/bench/calibration';
    getJson<BackgroundPlan>(configPath).then(plan => {
      if (active && plan.length_m > 0 && plan.width_m > 0 && Array.isArray(plan.cameras)
          && plan.cameras.every(camera => camera.plane.length === 4)) setBackgroundPlan(plan);
    }).catch(() => { if (active) setBackgroundPlan(null); });
    return () => {active = false;};
  }, [capture, independentViews]);

  const imageAvailable = Boolean(frameUrl || (independentViews && backgroundPlan));
  const imageBase = background && backgroundPlan ? independentViews : '';
  const imageFrame = background && !imageBase ? frameUrl : '';

  const peak = useMemo(() => strongestPoint(capture), [capture]);
  const location = point ?? peak;
  const reading = location && readPoint(capture, location);
  const coverage = layer === 'coverage';
  const showCoverageSummary = coverage && !point;
  const observed = capture.cameras.filter(camera => camera.status === 'observed').length;
  const seen = capture.coverage.some(count => count > 0);
  const peakIntensity = peak ? (readPoint(capture, peak).intensity ?? 0) : 0;
  const relativeIntensity = reading?.intensity != null && peakIntensity > 0 ? Math.round(100 * reading.intensity / peakIntensity) : 0;

  useEffect(() => {
    if (!expanded) return;
    const dialog = dialogRef.current;
    dialog?.showModal();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      dialog?.close();
      document.body.style.overflow = previousOverflow;
      trigger.current?.focus();
    };
  }, [expanded]);

  const mapCard = <section className={`${styles.card} ${styles.inlineCard}`} aria-label="Planta do aviário">
    <div className={styles.cardHead}>
      <div><h2>Área observada</h2>{demo && <p>Exemplo de distribuição</p>}</div>
      {display === 'map' && <button ref={trigger} type="button" className={styles.outline} onClick={() => {setZoom(1.5); setExpanded(true);}}>
        <span aria-hidden="true">⛶</span> Ampliar mapa
      </button>}
    </div>
    {independentViews && !import.meta.env.VITE_BENCH_MOCK_SOURCES && <p className={styles.benchWarning}>{import.meta.env.VITE_BENCH_REAL_FRAME
      ? 'Ensaio com dois recortes sobrepostos do mesmo quadro da visita.'
      : 'Ensaio fictício. As áreas de cobertura foram definidas para teste e não foram verificadas nas imagens.'}</p>}
    <div className={styles.displaySwitch} role="group" aria-label="Modo de visualização">
      <button type="button" aria-pressed={display === 'map'} onClick={() => setDisplay('map')}>Mapa</button>
      <button type="button" aria-pressed={display === 'edit'} onClick={() => setDisplay('edit')}>Ajustar câmeras</button>
    </div>
    {display === 'edit' ? <CameraEditor aviaryId={capture.aviary_id} cameraRecords={capture.cameras} onApplied={onApplied && (() => {setDisplay('map'); onApplied();})} />
 : <div className={styles.workarea}>
      <div className={styles.mapColumn}>
        <div className={styles.switcher} role="group" aria-label="Camada do mapa">
          <button type="button" aria-pressed={!coverage} onClick={() => setLayer('distribution')}>Distribuição das aves</button>
          <button type="button" aria-pressed={coverage} onClick={() => setLayer('coverage')}>Cobertura das câmeras</button>
        </div>
        <div className={styles.mat}>
          <div className={styles.frameMeta}><span>Vista superior</span><time>{time}</time></div>
          {imageAvailable && <div className={styles.backgroundControls}>
            <label><input type="checkbox" checked={background} onChange={event => setBackground(event.target.checked)} /> Imagem das câmeras</label>
            {background && <label>Intensidade do mapa
              <input type="range" min="0" max="100" value={intensity} onChange={event => setIntensity(Number(event.target.value))} />
              <span>{intensity}%</span>
            </label>}
          </div>}
          <div className={styles.stage}>
            <MapPlan capture={capture} layer={layer} point={point} onPoint={setPoint} zoom={1}
              imageBase={imageBase} frameUrl={imageFrame} backgroundPlan={backgroundPlan} intensity={intensity / 100} />
          </div>
          <div className={styles.legend} aria-label="Legenda">
            {coverage ? <><span><i className={styles.single} />Uma câmera</span><span><i className={styles.overlap} />Duas ou mais câmeras</span></>
              : <span>Menor <i className={styles.ramp} /> Maior concentração</span>}
            <span><i className={styles.unknown} />Sem imagem</span>
          </div>
        </div>
        <p className={styles.hint}>Selecione um ponto na planta para consultar a região.</p>
      </div>
      <div className={styles.side}>
        <div className={styles.readout} aria-live="polite" aria-atomic="true">
          {showCoverageSummary ? <>
            <h3>Cobertura da captura</h3>
            <p className={styles.position}>{observed}<small> / {capture.cameras.length}</small></p>
            <p className={styles.distance}>câmeras na planta</p>
          </> : <>
            <h3>{point ? 'Ponto selecionado' : 'Maior concentração'}</h3>
            {location && reading ? <>
              <dl className={styles.detail}>
                <div><dt>Visto por</dt><dd>{cameraCount(reading.coverage)}</dd></div>
                {point && !coverage && reading.intensity !== null && peakIntensity > 0 && <div><dt>Concentração</dt><dd>{relativeIntensity}% do pico</dd></div>}
              </dl>
            </> : <p>{seen ? 'Nenhuma detecção na área observada.' : 'Sem observação nesta captura.'}</p>}
          </>}
        </div>
        {(peak || point) && !showCoverageSummary && <button type="button" className={styles.textButton} onClick={() => setPoint(point ? null : peak)}>
          {point ? (coverage ? 'Ver resumo da cobertura' : (peak ? 'Voltar à maior concentração' : 'Limpar seleção')) : 'Localizar na planta'}
          <span aria-hidden="true"> ↗</span>
        </button>}
      </div>
    </div>}
  </section>;

  return <>
    {mapCard}
    {expanded && <dialog className={styles.dialog} ref={dialogRef} aria-label="Mapa ampliado" onCancel={() => setExpanded(false)}>
      <div className={styles.viewer}>
        <div className={styles.zoomBar} role="group" aria-label="Controles do mapa ampliado">
          <button type="button" aria-label="Diminuir zoom" disabled={zoom <= 1} onClick={() => setZoom(zoom - 0.5)}>−</button>
          <output aria-live="polite">{Math.round(zoom * 100)}%</output>
          <button type="button" aria-label="Aumentar zoom" disabled={zoom >= 3} onClick={() => setZoom(zoom + 0.5)}>+</button>
          <button type="button" onClick={() => setZoom(1)}>Ajustar à tela</button>
          <button type="button" className={styles.close} autoFocus aria-label="Fechar ampliação" onClick={() => setExpanded(false)}>Fechar</button>
        </div>
        <div className={styles.scroll} tabIndex={0} role="region" aria-label="Percorrer a planta">
          <MapPlan capture={capture} layer={layer} point={point} zoom={zoom}
            imageBase={imageBase} frameUrl={imageFrame} backgroundPlan={backgroundPlan} intensity={intensity / 100} />
        </div>
      </div>
    </dialog>}
  </>;
}

const statusLabel: Record<SpatialCamera['status'], string> = {
  observed: 'Na planta', missing: 'Sem captura no intervalo',
  uncalibrated: 'Sem calibração', invalid: 'Imagem sem análise válida',
};

export default function MapSnapshot({capture, demo = false, onApplied}: {capture: SpatialMap; demo?: boolean; onApplied?: () => void}) {
  const [configure, setConfigure] = useState(() => !hasGrid(capture));
  const time = capture.captured_at ? (demo ? capture.captured_at : formatCaptureTime(capture.captured_at)) : 'Sem captura';
  const observed = capture.cameras.filter(camera => camera.status === 'observed').length;
  return <>
    {hasGrid(capture) ? <PlanPanel key={capture.captured_at} capture={capture} time={time} demo={demo} onApplied={onApplied} />
      : <section className={styles.card}><h2>Área observada</h2><p className={styles.hint}>
          {capture.length_m && capture.width_m ? 'Nenhuma observação espacial disponível para esta captura.'
            : 'O posicionamento das câmeras ainda não foi configurado.'}
        </p>
        <button type="button" className={styles.outline} onClick={() => setConfigure(value => !value)}>
          {configure ? 'Fechar ajustes' : 'Ajustar câmeras'}
        </button>
        {configure && <CameraEditor aviaryId={capture.aviary_id} cameraRecords={capture.cameras} onApplied={onApplied && (() => {setConfigure(false); onApplied();})} />}
      </section>}
    <section className={styles.cameraCard} aria-label="Câmeras da captura">
      <div><h2>Câmeras da captura</h2><p>{observed} de {capture.cameras.length} na planta</p>
        {!demo && capture.captured_at && <p>Intervalo de {capture.window_seconds} s · {time}</p>}</div>
      {capture.cameras.length ? <ul>{capture.cameras.map(camera =>
        <li key={camera.id} className={camera.status === 'observed' ? undefined : styles.missing}>
          <span className={styles.cameraName}>{camera.name || 'Câmera ' + camera.id}</span>
          <span>{statusLabel[camera.status]}</span>
          {!demo && camera.captured_at && <time dateTime={camera.captured_at}>{formatCaptureTime(camera.captured_at)}</time>}
        </li>)}</ul> : <p>Nenhuma câmera cadastrada neste aviário.</p>}
    </section>
  </>;
}
