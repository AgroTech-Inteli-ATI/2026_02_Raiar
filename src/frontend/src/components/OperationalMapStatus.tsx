import {useEffect, useState} from 'react';
import {createAviary, listAviaries, type AviaryRecord} from '../services/dashboardRepository';
import {formatCaptureTime, getSpatialMap, type SpatialMap} from '../services/spatialMap';
import styles from '../styles/aviary-map.module.css';
import MapSnapshot from './MapSnapshot';

function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Não foi possível carregar o monitoramento.';
}

function AviaryCaptures({aviaryId}: {aviaryId: number}) {
  const [at, setAt] = useState('');
  const [times, setTimes] = useState<string[]>([]);
  const [map, setMap] = useState<SpatialMap>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const loading = !map && !error;

  useEffect(() => {
    let active = true;
    getSpatialMap(aviaryId, at).then(result => {
      if (!active) return;
      setMap(result);
      const dates = [...new Set([...result.available_times, ...(at ? [at] : [])])];
      dates.sort((a, b) => Date.parse(b) - Date.parse(a));
      setTimes(dates);
    }).catch((cause: unknown) => {
      if (active) setError(errorText(cause));
    });
    return () => {active = false;};
  }, [aviaryId, at, revision]);

  function load(next: string) {
    setMap(undefined);
    setError('');
    setAt(next);
    setRevision(value => value + 1);
  }

  return <>
    <div className={styles.controls}>
      <label className={styles.captureSelect}>Captura · horário de Brasília
        <select value={at} onChange={event => load(event.target.value)}>
          <option value="">Mais recente</option>
          {!import.meta.env.VITE_BENCH_MOCK_SOURCES && times.map(value => <option key={value} value={value}>{formatCaptureTime(value)}</option>)}
        </select>
      </label>
      <button type="button" className={styles.outline} disabled={loading} onClick={() => load(at)}>Atualizar</button>
    </div>
    {loading && <p role="status">Buscando o mapa do aviário…</p>}
    {error && <p role="alert">{error}</p>}
    {map && <MapSnapshot capture={map} onApplied={() => load(import.meta.env.VITE_BENCH_MOCK_SOURCES ? '' : at)} />}
  </>;
}

export default function OperationalMapStatus() {
  const [aviaries, setAviaries] = useState<AviaryRecord[]>();
  const [selected, setSelected] = useState<number>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [type, setType] = useState<'rearing'|'normal'>('rearing');
  const [saving, setSaving] = useState(false);
  const [createError, setCreateError] = useState('');

  useEffect(() => {
    let active = true;
    listAviaries().then(result => {
      if (active) setAviaries(result);
    }).catch((cause: unknown) => {
      if (active) setError(errorText(cause));
    });
    return () => {active = false;};
  }, [revision]);

  function retry() {
    setAviaries(undefined);
    setError('');
    setRevision(value => value + 1);
  }

  async function addAviary(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || !aviaries) return;
    setSaving(true); setCreateError('');
    try {
      const created=await createAviary(name.trim(),Math.max(0,...aviaries.map(item=>item.number))+1,type);
      setAviaries(current => [...(current ?? []),created]);
      setSelected(created.id); setName(''); setCreating(false);
    } catch (cause) { setCreateError(errorText(cause)); }
    finally { setSaving(false); }
  }

  const current = aviaries?.find(aviary => aviary.id === selected) ?? aviaries?.[0];
  return <div className={styles.page}>
    <header className={styles.pageHead}>
      <h1>Mapa do aviário</h1>
      <div className={styles.headActions}>
      {current && <label className={styles.captureSelect}>Aviário
        <select value={current.id} onChange={event => setSelected(Number(event.target.value))}>
          {aviaries?.map(aviary => <option key={aviary.id} value={aviary.id}>{aviary.name || 'Aviário ' + aviary.number}</option>)}
        </select>
      </label>}
      {aviaries && <button className={styles.outline} type="button" onClick={()=>{setCreating(value=>!value); setCreateError('');}}>{creating ? 'Cancelar' : 'Adicionar aviário'}</button>}
      </div>
    </header>
    {creating && <form className={styles.createForm} onSubmit={addAviary}>
      <h2>Adicionar aviário</h2>
      <label>Nome <input required maxLength={255} value={name} onChange={event=>setName(event.target.value)} placeholder="Ex.: Aviário 2" /></label>
      <label>Tipo <select value={type} onChange={event=>setType(event.target.value as 'rearing'|'normal')}><option value="rearing">Recria</option><option value="normal">Normal</option></select></label>
      <button className={styles.outline} disabled={saving || !name.trim()} type="submit">{saving ? 'Criando…' : 'Criar aviário'}</button>
      {createError && <p role="alert">{createError}</p>}
    </form>}
    {error && <p role="alert">{error}</p>}
    {!error && !aviaries && <p role="status">Buscando os aviários…</p>}
    {aviaries?.length === 0 && <p>Nenhum aviário cadastrado.</p>}
    {(error || aviaries?.length === 0) && <button type="button" className={styles.outline} onClick={retry}>Atualizar</button>}
    {current && <AviaryCaptures key={current.id} aviaryId={current.id} />}
  </div>;
}
