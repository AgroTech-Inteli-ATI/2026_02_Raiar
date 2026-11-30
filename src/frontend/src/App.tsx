import React, {useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {
  AlertRecord,
  listAlerts,
} from './services/alertsRepository';
import {isApiConfigured} from './services/apiClient';
import {AviaryRecord, CameraRecord, checkApiHealth, listAviaries, listCameras} from './services/dashboardRepository';
import styles from './styles/dashboard.module.css';
import AviaryMap from './components/AviaryMap';
import CameraSettings from './components/CameraSettings';

type TabName = 'alerts' | 'configuration' | 'map';

const tabs: {id: TabName; label: string; hash: string}[] = [
  {id: 'alerts', label: 'Alertas', hash: '#alertas'},
  {id: 'map', label: 'Mapa do aviário', hash: '#mapa'},
  {id: 'configuration', label: 'Configuração', hash: '#configuracao'},
];

function subscribeToNavigation(onChange: () => void) {
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

function tabFromLocation(): TabName {
  return tabs.find(tab => tab.hash === window.location.hash)?.id ?? 'alerts';
}

const exampleCameras: CameraRecord[] = [1, 2, 3].map((id) => ({id, name: null, aviary_id: 1}));

function WarningIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v5.25M12 16.5h.01" />
    </svg>
  );
}

function ExampleFrame({alt}: {alt: string}) {
  return (
    <svg
      className={styles.exampleFrame}
      viewBox="0 0 640 360"
      role="img"
      aria-label={alt}
      focusable="false"
    >
      <rect width="640" height="360" className={styles.exampleBackdrop} />
      <path d="M0 250H640v110H0z" className={styles.exampleFloor} />
      <path d="M48 42h544v270H48z" className={styles.exampleGrid} />
      <path d="M48 132h544M48 222h544M229 42v270M411 42v270" className={styles.exampleGrid} />
      <g className={styles.exampleBird}>
        <ellipse cx="257" cy="198" rx="34" ry="22" />
        <circle cx="282" cy="182" r="15" />
        <path d="m295 182 15 6-15 5z" />
      </g>
      <g className={styles.exampleBird}>
        <ellipse cx="322" cy="211" rx="37" ry="23" />
        <circle cx="350" cy="193" r="15" />
        <path d="m363 193 15 6-15 5z" />
      </g>
      <g className={styles.exampleBird}>
        <ellipse cx="376" cy="228" rx="31" ry="20" />
        <circle cx="400" cy="212" r="13" />
        <path d="m412 212 13 5-13 5z" />
      </g>
    </svg>
  );
}

function AlertImage({alert}: {alert: AlertRecord}) {
  if (!alert.image) return null;
  const {url, alt, box} = alert.image;

  return (
    <figure className={styles.alertImage}>
      <div className={styles.imageFrame}>
        {alert.image.illustration ? (
          <ExampleFrame alt={alt} />
        ) : (
          <img src={url} alt={alt} />
        )}
        <span
          className={styles.boundingBox}
          aria-label="Região identificada pelo modelo"
          style={{
            left: `${box.x * 100}%`,
            top: `${box.y * 100}%`,
            width: `${box.width * 100}%`,
            height: `${box.height * 100}%`,
          }}
        />
      </div>
      <figcaption>
        {alert.image.illustration ? 'Ilustração de exemplo, sem imagem real.' : 'Imagem associada ao alerta'}
      </figcaption>
    </figure>
  );
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(date);
}

export default function DashboardPage() {
  const activeTab = useSyncExternalStore(subscribeToNavigation, tabFromLocation);
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [isDemoData, setIsDemoData] = useState(true);
  const [demoNotice, setDemoNotice] = useState<string | undefined>();
  const [cameras, setCameras] = useState<CameraRecord[]>(exampleCameras);
  const [aviaries, setAviaries] = useState<AviaryRecord[]>([]);
  const [cameraLoadError, setCameraLoadError] = useState<string | undefined>();
  const [connectionStatus, setConnectionStatus] = useState<'checking' | 'connected' | 'offline' | 'unconfigured'>(
    isApiConfigured ? 'checking' : 'unconfigured',
  );
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | undefined>();
  const [cameraFilter, setCameraFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const loadAlertPanel = activeTab !== 'map';

  useEffect(() => {
    if (!loadAlertPanel) return;
    let mounted = true;
    setLoading(true);
    setErrorMessage(undefined);

    async function loadDashboard() {
      const [alertsResult, camerasResult, aviariesResult, healthResult] = await Promise.allSettled([
        listAlerts(),
        isApiConfigured ? listCameras() : Promise.resolve(exampleCameras),
        isApiConfigured ? listAviaries() : Promise.resolve([] as AviaryRecord[]),
        isApiConfigured ? checkApiHealth() : Promise.resolve(false),
      ]);

      if (!mounted) return;
      if (alertsResult.status === 'fulfilled') {
        setAlerts(alertsResult.value.alerts);
        setIsDemoData(alertsResult.value.source === 'demo');
        setDemoNotice(alertsResult.value.notice);
      } else {
        setErrorMessage(alertsResult.reason instanceof Error
          ? alertsResult.reason.message
          : 'Não foi possível carregar os avisos. Tente novamente em instantes.');
      }

      if (camerasResult.status === 'fulfilled') {
        setCameras(camerasResult.value);
        setCameraLoadError(undefined);
      } else {
        setCameras(exampleCameras);
        setCameraLoadError(camerasResult.reason instanceof Error
          ? camerasResult.reason.message
          : 'Não foi possível carregar as câmeras.');
      }

      setAviaries(aviariesResult.status === 'fulfilled' ? aviariesResult.value : []);
      setConnectionStatus(!isApiConfigured ? 'unconfigured'
        : healthResult.status === 'fulfilled' && healthResult.value ? 'connected' : 'offline');
      setLoading(false);
    }

    void loadDashboard();
    return () => {
      mounted = false;
    };
  }, [reloadKey, loadAlertPanel]);

  const aviaryLabels = useMemo(
    () => new Map(aviaries.map((aviary) => [aviary.id, aviary.name || `Aviário ${aviary.number}`])),
    [aviaries],
  );

  const visibleAlerts = useMemo(
    () =>
      alerts.filter((alert) => {
        const matchesCamera = cameraFilter === 'all' || String(alert.camera_id) === cameraFilter;
        const matchesDate = !dateFilter || alert.datetime.slice(0, 10) === dateFilter;
        return matchesCamera && matchesDate;
      }),
    [alerts, cameraFilter, dateFilter],
  );

  function moveTab(event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    let nextIndex: number | undefined;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length;
    if (event.key === 'ArrowLeft') nextIndex = (currentIndex + tabs.length - 1) % tabs.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = tabs.length - 1;
    if (nextIndex !== undefined) {
      event.preventDefault();
      const nextTab = tabs[nextIndex];
      window.location.hash = nextTab.hash;
      tabRefs.current[nextIndex]?.focus();
    }
  }

  return (
    <main className={styles.dashboard}>
        <header className={styles.topbar}>
          <a className={styles.wordmark} href="#inicio" aria-label="Raiar Orgânicos, início">
            <img src={`${import.meta.env.BASE_URL}logo.svg`} alt="Raiar" />
          </a>
          <div className={styles.topbarMeta}>
            <span className={styles.topbarLabel}>Monitoramento do aviário</span>
            {activeTab !== 'map' && <span className={styles.connectionStatus} role="status" aria-live="polite">
              <span className={`${styles.statusDot} ${connectionStatus === 'connected' ? styles.statusConnected : ''}`} aria-hidden="true" />
              {connectionStatus === 'checking' ? 'Verificando monitoramento'
                : connectionStatus === 'connected' ? 'Conectado ao monitoramento'
                  : connectionStatus === 'offline' ? 'Sem conexão com o monitoramento'
                    : 'Demonstração sem API configurada'}
            </span>}
          </div>
        </header>

        <section className={`${styles.content} ${activeTab === 'map' ? styles.mapContent : ''}`} id="inicio">
          <div className={styles.tabs} role="tablist" aria-label="Seções do painel">
            {tabs.map((tab, index) => (
              <button
                key={tab.id}
                ref={(element) => {
                  tabRefs.current[index] = element;
                }}
                id={`tab-${tab.id}`}
                className={`${styles.tab} ${activeTab === tab.id ? styles.tabActive : ''}`}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.id}
                aria-controls={`panel-${tab.id}`}
                tabIndex={activeTab === tab.id ? 0 : -1}
                onClick={() => {window.location.hash = tab.hash;}}
                onKeyDown={(event) => moveTab(event, index)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeTab === 'alerts' && (
            <section
              className={styles.panel}
              role="tabpanel"
              id="panel-alerts"
              aria-labelledby="tab-alerts"
              tabIndex={0}
            >
              <div className={styles.panelHeading}>
                <div>
                  <h1>Alertas</h1>
                  <p>Registros recebidos do monitoramento.</p>
                </div>
                {!loading && !errorMessage && (
                  <span className={styles.resultCount}>
                    {visibleAlerts.length} {visibleAlerts.length === 1 ? 'registro' : 'registros'}
                  </span>
                )}
              </div>

              {isDemoData && !errorMessage && (
                <div className={styles.demoNotice} role="note">
                  <span className={styles.noticeDot} aria-hidden="true" />
                  <span>{demoNotice ? `${demoNotice} Os registros abaixo são exemplos.` : 'Visualização demonstrativa. Os registros abaixo são exemplos.'}</span>
                </div>
              )}

              <div className={styles.filters}>
                <label>
                  <span>Câmera</span>
                  <select
                    value={cameraFilter}
                    onChange={(event) => setCameraFilter(event.target.value)}
                    aria-label="Filtrar alertas por câmera"
                  >
                    <option value="all">Todas as câmeras</option>
                    {cameras.map((camera) => (
                      <option key={camera.id} value={camera.id}>
                        {camera.name?.trim() || `Câmera ${camera.id}`}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Data</span>
                  <input
                    type="date"
                    value={dateFilter}
                    onChange={(event) => setDateFilter(event.target.value)}
                    aria-label="Filtrar alertas por data"
                  />
                </label>
                {(cameraFilter !== 'all' || dateFilter) && (
                  <button
                    className={styles.clearFilters}
                    type="button"
                    onClick={() => {
                      setCameraFilter('all');
                      setDateFilter('');
                    }}
                  >
                    Limpar filtros
                  </button>
                )}
              </div>

              {cameraLoadError && (
                <p className={styles.dataHint} role="status">{cameraLoadError} Os filtros de exemplo estão disponíveis.</p>
              )}

              {loading ? (
                <div className={styles.stateCard} role="status" aria-live="polite">
                  <span className={styles.spinner} aria-hidden="true" />
                  <p>Carregando os registros…</p>
                </div>
              ) : errorMessage ? (
                <div className={styles.stateCard} role="alert">
                  <h3>Não foi possível carregar os avisos</h3>
                  <p>{errorMessage}</p>
                  <button
                    className={styles.secondaryButton}
                    type="button"
                    onClick={() => setReloadKey((current) => current + 1)}
                  >
                    Tentar novamente
                  </button>
                </div>
              ) : visibleAlerts.length === 0 ? (
                <div className={styles.stateCard}>
                  <h3>Nenhum alerta encontrado</h3>
                  <p>Não há registros para os filtros escolhidos.</p>
                </div>
              ) : (
                <ul className={styles.alertList} aria-label="Lista de alertas">
                  {visibleAlerts.map((alert) => (
                    <li className={styles.alertCard} key={alert.id}>
                      <div className={styles.alertMarker} aria-hidden="true">
                        <WarningIcon />
                      </div>
                      <div className={styles.alertDetails}>
                        <div className={styles.alertTitleRow}>
                          <h3>{alert.alarm_type}</h3>
                          <time dateTime={alert.datetime}>{formatDate(alert.datetime)}</time>
                        </div>
                        <p>
                          <span>{cameras.find((camera) => camera.id === alert.camera_id)?.name?.trim() || `Câmera ${alert.camera_id}`}</span>
                          <span className={styles.detailSeparator} aria-hidden="true">·</span>
                          <span>{aviaryLabels.get(alert.aviary_id) || `Aviário ${alert.aviary_id}`}</span>
                        </p>
                        <AlertImage alert={alert} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {activeTab === 'configuration' && (
            <section
              role="tabpanel"
              id="panel-configuration"
              aria-labelledby="tab-configuration"
              tabIndex={0}
            >
              <CameraSettings onSaved={()=>setReloadKey(current=>current+1)} />
            </section>
          )}

          {activeTab === 'map' && (
            <section
              role="tabpanel"
              id="panel-map"
              aria-labelledby="tab-map"
              tabIndex={0}
            >
              <AviaryMap />
            </section>
          )}

          {activeTab !== 'map' && <footer className={styles.pageFooter}>
            <span>Raiar Orgânicos</span>
            <span>Informação para acompanhar o cuidado com as aves.</span>
          </footer>}
        </section>
    </main>
  );
}
