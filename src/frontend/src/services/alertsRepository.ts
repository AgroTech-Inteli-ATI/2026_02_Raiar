import {ApiRequestError, getJson, isApiConfigured} from './apiClient';

/**
 * Camada de dados da aba de alertas.
 * Sem API configurada ou sem rota de alertas, retorna exemplos locais.
 */
export type BoundingBox = {x: number; y: number; width: number; height: number};

export type AlertRecord = {
  id: number;
  camera_id: number;
  aviary_id: number;
  datetime: string;
  alarm_type: string;
  image?: {
    url: string;
    alt: string;
    box: BoundingBox;
    illustration?: boolean;
  };
};

export type AlertsResult = {
  alerts: AlertRecord[];
  source: 'demo' | 'api';
  notice?: string;
};

type AlertPage = {alerts: AlertRecord[]; hasMore: boolean; offset?: number};
const alertsPageSize = 100;

function isAlertRecord(value: unknown): value is AlertRecord {
  if (!value || typeof value !== 'object') return false;
  const alert = value as Record<string, unknown>;
  return Number.isInteger(alert.id)
    && Number.isInteger(alert.camera_id)
    && Number.isInteger(alert.aviary_id)
    && typeof alert.datetime === 'string'
    && typeof alert.alarm_type === 'string';
}

function parseAlertPage(payload: unknown): AlertPage {
  if (!payload || typeof payload !== 'object') {
    throw new ApiRequestError('O serviço enviou uma lista de avisos em formato inesperado.', 'request');
  }
  const page = payload as Record<string, unknown>;
  const records = Array.isArray(page.alerts) ? page.alerts : page.data;
  if (!Array.isArray(records) || !records.every(isAlertRecord)) {
    throw new ApiRequestError('O serviço enviou uma lista de avisos em formato inesperado.', 'request');
  }
  if (page.pagination === undefined) return {alerts: records, hasMore: false};
  if (!page.pagination || typeof page.pagination !== 'object'
    || typeof (page.pagination as Record<string, unknown>).has_more !== 'boolean') {
    throw new ApiRequestError('O serviço enviou dados de paginação em formato inesperado.', 'request');
  }
  const pagination = page.pagination as Record<string, unknown>;
  return {
    alerts: records,
    hasMore: pagination.has_more as boolean,
    offset: typeof pagination.offset === 'number' ? pagination.offset : undefined,
  };
}

const demoAlerts: AlertRecord[] = [
  {
    id: 1,
    camera_id: 1,
    aviary_id: 1,
    datetime: '2026-11-15T09:42:00-03:00',
    alarm_type: 'Possível amontoamento',
    image: {
      url: 'demo-frame',
      alt: 'Ilustração de exemplo de quadro de câmera com região destacada.',
      illustration: true,
      box: {x: 0.43, y: 0.27, width: 0.28, height: 0.46},
    },
  },
  {
    id: 2,
    camera_id: 2,
    aviary_id: 1,
    datetime: '2026-11-15T08:15:00-03:00',
    alarm_type: 'Aves sobrepostas',
  },
  {
    id: 3,
    camera_id: 3,
    aviary_id: 1,
    datetime: '2026-11-14T17:05:00-03:00',
    alarm_type: 'Possível amontoamento',
  },
];

export async function listAlerts(): Promise<AlertsResult> {
  if (!isApiConfigured) {
    return {alerts: demoAlerts, source: 'demo'};
  }

  try {
    const rows: AlertRecord[] = [];
    let offset = 0;
    while (true) {
      const payload = await getJson<unknown>(`/alerts?limit=${alertsPageSize}&offset=${offset}`);
      const page = parseAlertPage(payload);
      rows.push(...page.alerts);
      if (!page.hasMore) break;
      if (page.alerts.length === 0 || offset + page.alerts.length > 1_000_000) {
        throw new ApiRequestError('Não foi possível carregar a lista completa de avisos.', 'request');
      }
      offset = (page.offset ?? offset) + page.alerts.length;
    }
    return {alerts: rows, source: 'api'};
  } catch (error) {
    if (error instanceof ApiRequestError && error.kind === 'not-found') {
      return {
        alerts: demoAlerts,
        source: 'demo',
        notice: 'Os avisos ainda não estão disponíveis neste ambiente.',
      };
    }
    throw error;
  }
}
