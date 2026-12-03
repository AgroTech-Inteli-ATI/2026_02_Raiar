import React, {useEffect, useMemo, useRef, useState} from 'react';
import {listAlerts, type AlertRecord} from './services/alertsRepository';
import {isApiConfigured} from './services/apiClient';
import {checkApiHealth, listAviaries, listCameras, type AviaryRecord, type CameraRecord} from './services/dashboardRepository';
import {AlertsTab, AviaryMapTab, ConfigurationTab, ConnectionStatus} from './components/DashboardComponents';
import AviaryMap from './components/AviaryMap';
import CameraSettings from './components/CameraSettings';
import styles from './styles/dashboard.module.css';

type TabName = 'alerts' | 'configuration' | 'map';
const tabs: {id: TabName; label: string; hash: string}[] = [
  {id: 'alerts', label: 'Alertas', hash: '#alertas'},
  {id: 'configuration', label: 'Configuração', hash: '#configuracao'},
  {id: 'map', label: 'Mapa do aviário', hash: '#mapa'},
];
const exampleCameras: CameraRecord[] = [1, 2, 3].map((id) => ({id, name: null, raspberry_id: id, aviary_id: 1, active: true}));

export default function DashboardPage() {
  const [activeTab, setActiveTab] = useState<TabName>(() => tabs.find((tab) => tab.hash === window.location.hash)?.id ?? 'alerts');
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [alertsFiltersAppliedByApi, setAlertsFiltersAppliedByApi] = useState(false);
  const [isDemoData, setIsDemoData] = useState(true);
  const [demoNotice, setDemoNotice] = useState<string | undefined>();
  const [cameras, setCameras] = useState<CameraRecord[]>(exampleCameras);
  const [aviaries, setAviaries] = useState<AviaryRecord[]>([]);
  const [cameraLoadError, setCameraLoadError] = useState<string | undefined>();
  const [connectionStatus, setConnectionStatus] = useState<'checking' | 'connected' | 'offline' | 'unconfigured'>(isApiConfigured ? 'checking' : 'unconfigured');
  const [protectedStatus, setProtectedStatus] = useState<'checking' | 'available' | 'unavailable' | 'unconfigured'>(isApiConfigured ? 'checking' : 'unconfigured');
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | undefined>();
  const [cameraFilter, setCameraFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    const syncTab = () => setActiveTab(tabs.find((tab) => tab.hash === window.location.hash)?.id ?? 'alerts');
    window.addEventListener('hashchange', syncTab);
    return () => window.removeEventListener('hashchange', syncTab);
  }, []);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    async function loadDashboard() {
      const [camerasResult, aviariesResult, healthResult] = await Promise.allSettled([
        isApiConfigured ? listCameras() : Promise.resolve(exampleCameras),
        isApiConfigured ? listAviaries() : Promise.resolve([] as AviaryRecord[]),
        isApiConfigured ? checkApiHealth() : Promise.resolve(false),
      ]);
      if (!mounted) return;
      if (camerasResult.status === 'fulfilled') {
        setCameras(camerasResult.value);
        setCameraLoadError(undefined);
      } else {
        setCameras(exampleCameras);
        setCameraLoadError(camerasResult.reason instanceof Error ? camerasResult.reason.message : 'Não foi possível carregar as câmeras.');
      }
      setAviaries(aviariesResult.status === 'fulfilled' ? aviariesResult.value : []);
      setProtectedStatus(!isApiConfigured ? 'unconfigured'
        : camerasResult.status === 'fulfilled' && aviariesResult.status === 'fulfilled' ? 'available' : 'unavailable');
      setConnectionStatus(!isApiConfigured ? 'unconfigured' : healthResult.status === 'fulfilled' && healthResult.value ? 'connected' : 'offline');
      setLoading(false);
    }
    void loadDashboard();
    return () => { mounted = false; };
  }, [reloadKey]);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setErrorMessage(undefined);
    void listAlerts({cameraId: cameraFilter, date: dateFilter}).then((result) => {
      if (!mounted) return;
      setAlerts(result.alerts);
      setAlertsFiltersAppliedByApi(result.filtersAppliedByApi);
      setIsDemoData(result.source === 'demo');
      setDemoNotice(result.notice);
    }).catch((error: unknown) => {
      if (!mounted) return;
      setErrorMessage(error instanceof Error ? error.message : 'Não foi possível carregar os avisos. Tente novamente em instantes.');
    }).finally(() => {
      if (mounted) setLoading(false);
    });
    return () => { mounted = false; };
  }, [cameraFilter, dateFilter, reloadKey]);

  const visibleAlerts = useMemo(() => {
    if (alertsFiltersAppliedByApi && !isDemoData) return alerts;
    return alerts.filter((alert) => {
    const matchesCamera = cameraFilter === 'all' || String(alert.camera_id) === cameraFilter;
    const matchesDate = !dateFilter || alert.datetime.slice(0, 10) === dateFilter;
    return matchesCamera && matchesDate;
    });
  }, [alerts, alertsFiltersAppliedByApi, cameraFilter, dateFilter, isDemoData]);

  const pageIntro = {
    alerts: {eyebrow: 'Acompanhamento diário', title: 'Olá, vamos acompanhar o aviário?', copy: 'Aqui você encontra os avisos registrados pelas câmeras.'},
    configuration: {eyebrow: 'Equipamento e preferências', title: 'Acompanhe o funcionamento', copy: 'Consulte as câmeras, sua seleção visual e indicadores disponíveis.'},
    map: {eyebrow: 'Distribuição por câmera', title: 'Veja a concentração no aviário', copy: 'Os níveis resumem as análises válidas recebidas para cada câmera.'},
  }[activeTab];

  function moveTab(event: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) {
    let nextIndex: number | undefined;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length;
    if (event.key === 'ArrowLeft') nextIndex = (currentIndex + tabs.length - 1) % tabs.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = tabs.length - 1;
    if (nextIndex !== undefined) {
      event.preventDefault();
      const nextTab = tabs[nextIndex];
      setActiveTab(nextTab.id);
      window.location.hash = nextTab.hash;
      tabRefs.current[nextIndex]?.focus();
    }
  }

  return (
    <main className={styles.dashboard}>
      <header className={styles.topbar}>
        <a className={styles.wordmark} href="#inicio" aria-label="Raiar Orgânicos, início"><img src={`${import.meta.env.BASE_URL}logo.svg`} alt="Raiar" /></a>
        <div className={styles.topbarMeta}>
          <span className={styles.topbarLabel}>Monitoramento do aviário</span>
          <ConnectionStatus status={connectionStatus} protectedStatus={protectedStatus} />
        </div>
      </header>
      <section className={styles.content} id="inicio">
        <div className={styles.pageIntro}><div><p className={styles.eyebrow}>{pageIntro.eyebrow}</p><h1>{pageIntro.title}</h1><p className={styles.introCopy}>{pageIntro.copy}</p></div></div>
        <div className={styles.tabs} role="tablist" aria-label="Seções do painel">
          {tabs.map((tab, index) => <button key={tab.id} ref={(element) => {tabRefs.current[index] = element;}} id={`tab-${tab.id}`} className={`${styles.tab} ${activeTab === tab.id ? styles.tabActive : ''}`} type="button" role="tab" aria-selected={activeTab === tab.id} aria-controls={activeTab === tab.id ? `panel-${tab.id}` : undefined} tabIndex={activeTab === tab.id ? 0 : -1} onClick={() => {setActiveTab(tab.id); window.location.hash = tab.hash;}} onKeyDown={(event) => moveTab(event, index)}>{tab.label}</button>)}
        </div>
        {activeTab === 'alerts' && <AlertsTab alerts={visibleAlerts} cameras={cameras} aviaries={aviaries} isDemoData={isDemoData} demoNotice={demoNotice} loading={loading} errorMessage={errorMessage} cameraLoadError={cameraLoadError} cameraFilter={cameraFilter} dateFilter={dateFilter} onCameraFilter={setCameraFilter} onDateFilter={setDateFilter} onClearFilters={() => {setCameraFilter('all'); setDateFilter('');}} onRetry={() => setReloadKey((current) => current + 1)} />}
        {activeTab === 'configuration' && <><CameraSettings onSaved={() => setReloadKey((current) => current + 1)} /><ConfigurationTab cameras={cameras} aviaries={aviaries} loading={loading} errorMessage={cameraLoadError} isApiConfigured={isApiConfigured} onRetry={() => setReloadKey((current) => current + 1)} /></>}
        {activeTab === 'map' && <><AviaryMap /><AviaryMapTab cameras={cameras} aviaries={aviaries} cameraError={cameraLoadError} onRetry={() => setReloadKey((current) => current + 1)} /></>}
        <footer className={styles.pageFooter}><span>Raiar Orgânicos</span><span>Informação para acompanhar o cuidado com as aves.</span></footer>
      </section>
    </main>
  );
}
