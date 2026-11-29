import {useState, type ReactNode} from 'react';
import type {AlertRecord} from '../services/alertsRepository';
import type {AviaryRecord, CameraRecord} from '../services/dashboardRepository';
import styles from '../styles/dashboard.module.css';

export function ConnectionStatus({
  status,
}: {
  status: 'checking' | 'connected' | 'offline' | 'unconfigured';
}) {
  return (
    <span className={styles.connectionStatus} role="status" aria-live="polite">
      <span className={`${styles.statusDot} ${status === 'connected' ? styles.statusConnected : ''}`} aria-hidden="true" />
      {status === 'checking' ? 'Verificando monitoramento'
        : status === 'connected' ? 'Conectado ao monitoramento'
          : status === 'offline' ? 'Sem conexão com o monitoramento'
            : 'Demonstração sem API configurada'}
    </span>
  );
}

export function ExampleFrame({alt}: {alt: string}) {
  return (
    <svg className={styles.exampleFrame} viewBox="0 0 640 360" role="img" aria-label={alt} focusable="false">
      <rect width="640" height="360" className={styles.exampleBackdrop} />
      <path d="M0 250H640v110H0z" className={styles.exampleFloor} />
      <path d="M48 42h544v270H48z" className={styles.exampleGrid} />
      <path d="M48 132h544M48 222h544M229 42v270M411 42v270" className={styles.exampleGrid} />
      <g className={styles.exampleBird}><ellipse cx="257" cy="198" rx="34" ry="22" /><circle cx="282" cy="182" r="15" /><path d="m295 182 15 6-15 5z" /></g>
      <g className={styles.exampleBird}><ellipse cx="322" cy="211" rx="37" ry="23" /><circle cx="350" cy="193" r="15" /><path d="m363 193 15 6-15 5z" /></g>
      <g className={styles.exampleBird}><ellipse cx="376" cy="228" rx="31" ry="20" /><circle cx="400" cy="212" r="13" /><path d="m412 212 13 5-13 5z" /></g>
    </svg>
  );
}

function WarningIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.25M12 16.5h.01" /></svg>;
}

export function AlertCard({
  alert,
  cameraName,
  aviaryName,
}: {
  alert: AlertRecord;
  cameraName: string;
  aviaryName: string;
}) {
  const date = new Date(alert.datetime);
  const formattedDate = Number.isNaN(date.getTime()) ? alert.datetime : new Intl.DateTimeFormat('pt-BR', {dateStyle: 'short', timeStyle: 'short'}).format(date);
  return (
    <li className={styles.alertCard}>
      <div className={styles.alertMarker} aria-hidden="true"><WarningIcon /></div>
      <div className={styles.alertDetails}>
        <div className={styles.alertTitleRow}><h3>{alert.alarm_type}</h3><time dateTime={alert.datetime}>{formattedDate}</time></div>
        <p><span>{cameraName}</span><span className={styles.detailSeparator} aria-hidden="true">·</span><span>{aviaryName}</span></p>
        {alert.image && <figure className={styles.alertImage}>
          <div className={styles.imageFrame}>
            {alert.image.illustration ? <ExampleFrame alt={alert.image.alt} /> : <img src={alert.image.url} alt={alert.image.alt} />}
            <span className={styles.boundingBox} role="img" aria-label={`Região destacada na imagem: ${alert.alarm_type}`} style={{left: `${alert.image.box.x * 100}%`, top: `${alert.image.box.y * 100}%`, width: `${alert.image.box.width * 100}%`, height: `${alert.image.box.height * 100}%`}} />
          </div>
          <figcaption>{alert.image.illustration ? 'Ilustração de exemplo, sem imagem real.' : 'Imagem associada ao alerta'}</figcaption>
        </figure>}
      </div>
    </li>
  );
}

export function AlertsTab({
  alerts,
  cameras,
  aviaries,
  isDemoData,
  demoNotice,
  loading,
  errorMessage,
  cameraLoadError,
  cameraFilter,
  dateFilter,
  onCameraFilter,
  onDateFilter,
  onClearFilters,
  onRetry,
}: {
  alerts: AlertRecord[];
  cameras: CameraRecord[];
  aviaries: AviaryRecord[];
  isDemoData: boolean;
  demoNotice?: string;
  loading: boolean;
  errorMessage?: string;
  cameraLoadError?: string;
  cameraFilter: string;
  dateFilter: string;
  onCameraFilter: (value: string) => void;
  onDateFilter: (value: string) => void;
  onClearFilters: () => void;
  onRetry: () => void;
}) {
  const aviaryLabels = new Map(aviaries.map((aviary) => [aviary.id, aviary.name || `Aviário ${aviary.number}`]));
  return (
    <section className={styles.panel} role="tabpanel" id="panel-alerts" aria-labelledby="tab-alerts" tabIndex={0}>
      <div className={styles.panelHeading}>
        <div><h2>Alertas</h2><p>Registros recebidos do monitoramento.</p></div>
        {!loading && !errorMessage && <span className={styles.resultCount}>{alerts.length} {alerts.length === 1 ? 'registro' : 'registros'}</span>}
      </div>
      {isDemoData && !errorMessage && <div className={styles.demoNotice} role="note"><span className={styles.noticeDot} aria-hidden="true" /><span>{demoNotice ? `${demoNotice} Os registros abaixo são exemplos.` : 'Visualização demonstrativa. Os registros abaixo são exemplos.'}</span></div>}
      <div className={styles.filters}>
        <label><span>Câmera</span><select value={cameraFilter} onChange={(event) => onCameraFilter(event.target.value)} aria-label="Filtrar alertas por câmera"><option value="all">Todas as câmeras</option>{cameras.map((camera) => <option key={camera.id} value={camera.id}>{camera.name?.trim() || `Câmera ${camera.id}`}</option>)}</select></label>
        <label><span>Data</span><input type="date" value={dateFilter} onChange={(event) => onDateFilter(event.target.value)} aria-label="Filtrar alertas por data" /></label>
        {(cameraFilter !== 'all' || dateFilter) && <button className={styles.clearFilters} type="button" onClick={onClearFilters}>Limpar filtros</button>}
      </div>
      {cameraLoadError && <p className={styles.dataHint} role="status">{cameraLoadError} Os filtros de exemplo estão disponíveis.</p>}
      {loading ? <div className={styles.stateCard} role="status" aria-live="polite"><span className={styles.spinner} aria-hidden="true" /><p>Carregando os registros…</p></div>
        : errorMessage ? <div className={styles.stateCard} role="alert"><h3>Não foi possível carregar os avisos</h3><p>{errorMessage}</p><button className={styles.secondaryButton} type="button" onClick={onRetry}>Tentar novamente</button></div>
          : alerts.length === 0 ? <div className={styles.stateCard}><h3>Nenhum alerta encontrado</h3><p>Não há registros para os filtros escolhidos.</p></div>
            : <ul className={styles.alertList} aria-label="Lista de alertas">{alerts.map((alert) => <AlertCard key={alert.id} alert={alert} cameraName={cameras.find((camera) => camera.id === alert.camera_id)?.name?.trim() || `Câmera ${alert.camera_id}`} aviaryName={aviaryLabels.get(alert.aviary_id) || `Aviário ${alert.aviary_id}`} />)}</ul>}
    </section>
  );
}

const cameraPreferenceKey = 'raiar.dashboard.selectedCameras';

function readCameraPreference(): number[] | null {
  try {
    if (typeof window === 'undefined') return null;
    const value = window.localStorage.getItem(cameraPreferenceKey);
    if (value === null) return null;
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed.filter((id): id is number => Number.isInteger(id) && id > 0) : null;
  } catch {
    return null;
  }
}

export function ConfigurationTab({
  cameras,
  aviaries,
  loading,
  errorMessage,
  isApiConfigured,
  onRetry,
}: {
  cameras: CameraRecord[];
  aviaries: AviaryRecord[];
  loading: boolean;
  errorMessage?: string;
  isApiConfigured: boolean;
  onRetry: () => void;
}) {
  const [savedSelection, setSavedSelection] = useState<number[] | null>(readCameraPreference);
  const selectedIds = new Set(savedSelection ?? cameras.map((camera) => camera.id));
  const aviaryLabels = new Map(aviaries.map((aviary) => [aviary.id, aviary.name || `Aviário ${aviary.number}`]));

  function toggleCamera(cameraId: number) {
    const next = new Set(savedSelection ?? cameras.map((camera) => camera.id));
    if (next.has(cameraId)) next.delete(cameraId);
    else next.add(cameraId);
    const values = [...next];
    setSavedSelection(values);
    try {
      window.localStorage.setItem(cameraPreferenceKey, JSON.stringify(values));
    } catch {
      // A preferência continua ativa nesta tela quando o armazenamento local não está disponível.
    }
  }

  return (
    <section className={styles.panel} role="tabpanel" id="panel-configuration" aria-labelledby="tab-configuration" tabIndex={0}>
      <div className={styles.panelHeading}><div><h2>Configuração</h2><p>Escolha quais câmeras quer acompanhar neste painel.</p></div></div>
      <p className={styles.dataHint}>A seleção é uma preferência visual guardada neste navegador. Ela não altera o cadastro das câmeras.</p>
      {!isApiConfigured && <div className={styles.demoNotice} role="note"><span className={styles.noticeDot} aria-hidden="true" /><span>Câmeras de exemplo. Os dados reais dependem da conexão com o monitoramento.</span></div>}
      {loading ? <div className={styles.stateCard} role="status"><span className={styles.spinner} aria-hidden="true" /><p>Carregando as câmeras…</p></div>
        : errorMessage && isApiConfigured ? <div className={styles.stateCard} role="alert"><h3>Não foi possível carregar as câmeras</h3><p>{errorMessage}</p><button className={styles.secondaryButton} type="button" onClick={onRetry}>Tentar novamente</button></div>
          : cameras.length === 0 ? <div className={styles.stateCard}><h3>Nenhuma câmera encontrada</h3><p>As câmeras cadastradas aparecerão aqui.</p></div>
            : <ul className={styles.cameraList} aria-label="Câmeras disponíveis">{cameras.map((camera) => <li className={styles.cameraCard} key={camera.id}>
              <div className={styles.cameraHeading}><div><h3>{camera.name?.trim() || `Câmera ${camera.id}`}</h3><p>{aviaryLabels.get(camera.aviary_id) || `Aviário ${camera.aviary_id}`}</p></div><span className={camera.active ? styles.cameraActive : styles.cameraInactive}>{camera.active ? 'Ativa' : 'Inativa'}</span></div>
              <label className={styles.cameraSelect}><input type="checkbox" checked={selectedIds.has(camera.id)} onChange={() => toggleCamera(camera.id)} /><span>Incluir no meu acompanhamento</span></label>
              <div className={styles.cameraPreview} role="img" aria-label={`Prévia indisponível para ${camera.name?.trim() || `Câmera ${camera.id}`}`}>Prévia indisponível neste ambiente</div>
            </li>)}</ul>}
    </section>
  );
}

export function AviaryMapTab({children}: {children?: ReactNode}) {
  return <section className={styles.reservedPanel} role="tabpanel" id="panel-map" aria-labelledby="tab-map" tabIndex={0}>{children ?? <><h2>Mapa do aviário</h2><p>Esta área será preenchida em uma próxima etapa.</p></>}</section>;
}
