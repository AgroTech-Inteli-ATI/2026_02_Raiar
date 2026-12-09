import {useEffect, useState} from 'react';
import type {AlertRecord} from '../services/alertsRepository';
import type {AviaryRecord, CameraRecord} from '../services/dashboardRepository';
import {loadCameraMap, type ConcentrationBand, type MapSnapshot} from '../services/distributionMapRepository';
import {loadMetrics, METRIC_STALE_AFTER_MS, type MetricsSnapshot} from '../services/metricsRepository';
import styles from '../styles/dashboard.module.css';

export function ConnectionStatus({
  status,
  protectedStatus,
}: {
  status: 'checking' | 'connected' | 'offline' | 'unconfigured';
  protectedStatus: 'checking' | 'available' | 'unavailable' | 'unconfigured';
}) {
  return (
    <div className={styles.connectionGroup} role="status" aria-live="polite">
      <span className={styles.connectionStatus}>
        <span className={`${styles.statusDot} ${status === 'connected' ? styles.statusConnected : ''}`} aria-hidden="true" />
        {status === 'checking' ? 'Verificando serviço'
          : status === 'connected' ? 'Serviço respondendo'
            : status === 'offline' ? 'Sem conexão com o monitoramento'
              : 'Modo demonstrativo'}
      </span>
      {protectedStatus !== 'unconfigured' && <span className={styles.protectedStatus}>
        {protectedStatus === 'checking' ? 'Consultando câmeras e aviários'
          : protectedStatus === 'available' ? 'Câmeras e aviários disponíveis'
            : 'Não foi possível consultar câmeras e aviários'}
      </span>}
    </div>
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
  const [metrics, setMetrics] = useState<MetricsSnapshot | null>(null);
  const [metricsLoading, setMetricsLoading] = useState(true);
  const [metricsError, setMetricsError] = useState<string | undefined>();
  const [metricsReload, setMetricsReload] = useState(0);
  const selectedIds = new Set(savedSelection ?? cameras.map((camera) => camera.id));
  const aviaryLabels = new Map(aviaries.map((aviary) => [aviary.id, aviary.name || `Aviário ${aviary.number}`]));

  useEffect(() => {
    let mounted = true;
    setMetricsLoading(true);
    setMetricsError(undefined);
    void loadMetrics().then((result) => {
      if (mounted) setMetrics(result);
    }).catch((error: unknown) => {
      if (mounted) setMetricsError(error instanceof Error ? error.message : 'Não foi possível carregar as métricas.');
    }).finally(() => {
      if (mounted) setMetricsLoading(false);
    });
    return () => { mounted = false; };
  }, [metricsReload]);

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
              <label className={styles.cameraSelect}><input type="checkbox" checked={selectedIds.has(camera.id)} onChange={() => toggleCamera(camera.id)} /><span>Exibir no painel</span></label>
              <div className={styles.cameraPreview} role="img" aria-label={`Prévia indisponível para ${camera.name?.trim() || `Câmera ${camera.id}`}`}>Prévia indisponível neste ambiente</div>
            </li>)}</ul>}
      <section className={styles.metricsSection} aria-labelledby="metrics-title">
        <div className={styles.panelHeading}><div><h2 id="metrics-title">Desempenho do equipamento e do modelo</h2><p>Informações para acompanhar o funcionamento.</p></div></div>
        {!isApiConfigured && <p className={styles.dataHint}>Valores de exemplo. Os dados reais dependem de uma rota de métricas no monitoramento.</p>}
        {metricsLoading ? <div className={styles.stateCard} role="status"><span className={styles.spinner} aria-hidden="true" /><p>Carregando as métricas…</p></div>
          : metricsError ? <div className={styles.stateCard} role="alert"><h3>Não foi possível carregar as métricas</h3><p>{metricsError}</p><button className={styles.secondaryButton} type="button" onClick={() => setMetricsReload((value) => value + 1)}>Tentar novamente</button></div>
            : metrics && <>
              {(metrics.raspberry.source === 'example' || metrics.model.source === 'example') && isApiConfigured && <p className={styles.dataHint}>Valores de exemplo: as rotas de métricas ainda não responderam com dados.</p>}
              <div className={styles.metricGrid}>
                <MetricCard label="Temperatura do Raspberry" value={`${metrics.raspberry.value.temperature_c.toLocaleString('pt-BR')} °C`} collectedAt={metrics.raspberry.value.collected_at} source={metrics.raspberry.source} level={metrics.raspberry.value.temperature_c <= 69 ? 'normal' : metrics.raspberry.value.temperature_c < 80 ? 'attention' : 'high'} reference="Referência provisória: até 69 °C normal, de 70 °C a 79 °C atenção, 80 °C ou mais alta." explanation="Mostra o calor medido no Raspberry Pi. Uma coleta antiga aparece como desatualizada." />
                <MetricCard label="Uso do processador" value={`${metrics.raspberry.value.cpu_usage_pct.toLocaleString('pt-BR')}%`} collectedAt={metrics.raspberry.value.collected_at} source={metrics.raspberry.source} level={metrics.raspberry.value.cpu_usage_pct < 80 ? 'normal' : metrics.raspberry.value.cpu_usage_pct < 90 ? 'attention' : 'high'} reference="Referência provisória: abaixo de 80% normal, de 80% a 89% atenção, 90% ou mais alta." explanation="Indica quanto do processador está ocupado no momento da coleta." />
                <MetricCard label="Memória em uso" value={`${metrics.raspberry.value.memory_total_bytes > 0 ? (metrics.raspberry.value.memory_used_bytes / metrics.raspberry.value.memory_total_bytes * 100).toLocaleString('pt-BR', {maximumFractionDigits: 1}) : '—'}%`} detail={`${(metrics.raspberry.value.memory_used_bytes / 1_000_000_000).toLocaleString('pt-BR', {maximumFractionDigits: 2})} GB de ${(metrics.raspberry.value.memory_total_bytes / 1_000_000_000).toLocaleString('pt-BR', {maximumFractionDigits: 2})} GB`} collectedAt={metrics.raspberry.value.collected_at} source={metrics.raspberry.source} level={metrics.raspberry.value.memory_total_bytes > 0 ? (metrics.raspberry.value.memory_used_bytes / metrics.raspberry.value.memory_total_bytes * 100 < 80 ? 'normal' : metrics.raspberry.value.memory_used_bytes / metrics.raspberry.value.memory_total_bytes * 100 < 90 ? 'attention' : 'high') : undefined} reference="Referência provisória: abaixo de 80% normal, de 80% a 89% atenção, 90% ou mais alta." explanation="Compara a memória usada com o total disponível no Raspberry Pi." />
                <MetricCard label="Tempo para analisar" value={`${metrics.model.value.inference_latency_p95_ms.toLocaleString('pt-BR')} ms`} collectedAt={metrics.model.value.measured_at} source={metrics.model.source} detail={`Modelo ${metrics.model.value.model_version}`} explanation="Mostra o tempo de análise no percentil 95. Não há faixa de referência aprovada para este protótipo." />
                <MetricCard label="Imagens analisadas por segundo" value={`${metrics.model.value.processed_fps.toLocaleString('pt-BR')} fps`} collectedAt={metrics.model.value.measured_at} source={metrics.model.source} detail={`Meta informada: ${metrics.model.value.target_fps.toLocaleString('pt-BR')} fps`} explanation="Compara a velocidade observada com a meta enviada pelo serviço. Não há faixa de referência aprovada." />
              </div>
            </>}
      </section>
    </section>
  );
}

function MetricCard({
  label, value, detail, collectedAt, source, level, reference, explanation,
}: {
  label: string;
  value: string;
  detail?: string;
  collectedAt: string;
  source: 'example' | 'api';
  level?: 'normal' | 'attention' | 'high';
  reference?: string;
  explanation: string;
}) {
  const collectedTime = new Date(collectedAt);
  const stale = Number.isNaN(collectedTime.getTime()) || Date.now() - collectedTime.getTime() > METRIC_STALE_AFTER_MS;
  const timeText = Number.isNaN(collectedTime.getTime()) ? 'Horário indisponível' : new Intl.DateTimeFormat('pt-BR', {dateStyle: 'short', timeStyle: 'short'}).format(collectedTime);
  const levelText = level === 'normal' ? 'Normal' : level === 'attention' ? 'Atenção' : level === 'high' ? 'Alta' : undefined;
  return (
    <article className={styles.metricCard}>
      <div className={styles.metricHeading}><h3>{label}</h3><details className={styles.metricInfo}><summary aria-label={`Sobre ${label}`}>i</summary><p>{explanation}</p></details></div>
      <p className={styles.metricValue}>{value}</p>
      {detail && <p className={styles.metricDetail}>{detail}</p>}
      <p className={styles.metricTime}>Coletado em {timeText}</p>
      {stale && <span className={styles.metricStale} role="status">Desatualizado</span>}
      {levelText && <span className={`${styles.metricLevel} ${level === 'high' ? styles.metricLevelHigh : level === 'attention' ? styles.metricLevelAttention : ''}`}>{levelText}</span>}
      <p className={styles.metricReference}>{reference ?? 'Sem referência definida.'}</p>
      {source === 'example' && <span className={styles.metricExample}>Valor de exemplo</span>}
    </article>
  );
}

export function AviaryMapTab({cameras, aviaries, cameraError, onRetry}: {
  cameras: CameraRecord[];
  aviaries: AviaryRecord[];
  cameraError?: string;
  onRetry: () => void;
}) {
  const [map, setMap] = useState<MapSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | undefined>();
  const [reload, setReload] = useState(0);
  const aviaryLabels = new Map(aviaries.map((aviary) => [aviary.id, aviary.name || `Aviário ${aviary.number}`]));

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setError(undefined);
    if (cameraError) {
      setError('Não foi possível carregar as câmeras para compor o mapa.');
      setLoading(false);
      return () => { mounted = false; };
    }
    void loadCameraMap(cameras).then((result) => {
      if (mounted) setMap(result);
    }).catch((reason: unknown) => {
      if (mounted) setError(reason instanceof Error ? reason.message : 'Não foi possível carregar a distribuição.');
    }).finally(() => {
      if (mounted) setLoading(false);
    });
    return () => { mounted = false; };
  }, [cameraError, cameras, reload]);

  function retry() {
    onRetry();
    setReload((value) => value + 1);
  }

  return (
    <section className={styles.panel} role="tabpanel" id="panel-map" aria-labelledby="tab-map" tabIndex={0}>
      <div className={styles.panelHeading}><div><h2>Mapa do aviário</h2><p>Veja os níveis informados para cada câmera.</p></div></div>
      <div className={styles.demoNotice} role="note"><span className={styles.noticeDot} aria-hidden="true" /><span>Distribuição esquemática. Não representa a planta física nem a posição real das câmeras.</span></div>
      {map?.source === 'example' && <p className={styles.dataHint}>Níveis de exemplo. A consulta real depende da rota de distribuição no monitoramento.</p>}
      {map?.source === 'api' && <p className={styles.dataHint}>Níveis calculados pelo serviço com limites provisórios.</p>}
      {loading ? <div className={styles.stateCard} role="status"><span className={styles.spinner} aria-hidden="true" /><p>Carregando a distribuição…</p></div>
        : error ? <div className={styles.stateCard} role="alert"><h3>Não foi possível carregar o mapa</h3><p>{error}</p><button className={styles.secondaryButton} type="button" onClick={retry}>Tentar novamente</button></div>
          : !map || map.items.length === 0 ? <div className={styles.stateCard}><h3>Nenhuma câmera disponível</h3><p>As câmeras cadastradas aparecerão aqui.</p><button className={styles.secondaryButton} type="button" onClick={retry}>Tentar novamente</button></div>
            : <>
              <ul className={styles.mapGrid} aria-label="Distribuição esquemática por câmera">{map.items.map((item) => <li className={styles.mapCard} key={item.camera.id}>
                <h3>{item.camera.name?.trim() || `Câmera ${item.camera.id}`}</h3>
                <p>{aviaryLabels.get(item.camera.aviary_id) || `Aviário ${item.camera.aviary_id}`}</p>
                {item.concentration ? <span className={`${styles.mapLevel} ${levelClass(item.concentration)}`}>Nível {levelLabel(item.concentration)}</span> : <span className={styles.mapNoData}>Sem análise recente</span>}
                {item.validAnalysisCount !== undefined && <p className={styles.mapDetail}>{item.validAnalysisCount} análises válidas</p>}
                {item.lastAnalysisAt && <p className={styles.mapDetail}>Atualizado em {formatMetricTime(item.lastAnalysisAt)}</p>}
                {map.source === 'example' && <span className={styles.metricExample}>Valor de exemplo</span>}
              </li>)}</ul>
              <div className={styles.mapLegend} aria-label="Legenda dos níveis"><strong>Legenda</strong><span className={`${styles.mapLevel} ${styles.mapLevelLow}`}>Baixa</span><span className={`${styles.mapLevel} ${styles.mapLevelMedium}`}>Média</span><span className={`${styles.mapLevel} ${styles.mapLevelHigh}`}>Alta</span></div>
            </>}
    </section>
  );
}

function levelClass(level: ConcentrationBand) {
  return level === 'baixa' ? styles.mapLevelLow : level === 'média' ? styles.mapLevelMedium : styles.mapLevelHigh;
}

function levelLabel(level: ConcentrationBand) {
  return level === 'baixa' ? 'baixo' : level === 'média' ? 'médio' : 'alto';
}

function formatMetricTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('pt-BR', {dateStyle: 'short', timeStyle: 'short'}).format(date);
}
