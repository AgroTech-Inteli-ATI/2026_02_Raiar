import {useState} from 'react';
import {isApiConfigured} from '../services/apiClient';
import styles from '../styles/aviary-map.module.css';
import {demoSnapshots} from './demoMapData';
import MapSnapshot from './MapSnapshot';
import SharedAviaryMap from './SharedAviaryMap';

function DemoMap() {
  const [captures] = useState(demoSnapshots);
  const [index, setIndex] = useState(captures.length - 1);
  return <div className={styles.page}>
    <header className={styles.pageHead}>
      <div><span className={styles.example}>Dados de exemplo</span><h1>Mapa do aviário</h1></div>
      <label className={styles.captureSelect}>Horário da captura
        <select value={index} onChange={event => setIndex(Number(event.target.value))}>
          {captures.map((capture, i) => <option key={capture.captured_at} value={i}>
            {capture.captured_at}{i === captures.length - 1 ? ' · mais recente' : ''}
          </option>)}
        </select>
      </label>
    </header>
    <MapSnapshot capture={captures[index]} demo />
  </div>;
}

export default function AviaryMap() {
  return isApiConfigured ? <SharedAviaryMap /> : <DemoMap />;
}
