import {beforeEach, describe, expect, it, vi} from 'vitest';

const alertOne = {id: 1, camera_id: 1, aviary_id: 1, datetime: '2026-11-15T09:42:00-03:00', alarm_type: 'Possível amontoamento'};
const alertTwo = {id: 2, camera_id: 2, aviary_id: 1, datetime: '2026-11-15T08:15:00-03:00', alarm_type: 'Aves sobrepostas'};

describe('repositório de alertas', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('VITE_API_BASE_URL', '/api');
  });

  it('aceita a resposta legada com alerts', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({alerts: [alertOne]}), {status: 200})));
    const {listAlerts} = await import('../services/alertsRepository');
    await expect(listAlerts()).resolves.toMatchObject({alerts: [alertOne], source: 'api'});
  });

  it('aceita data e busca as páginas seguintes quando has_more está ativo', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({data: [alertOne], pagination: {limit: 1, offset: 0, has_more: true}}), {status: 200}))
      .mockResolvedValueOnce(new Response(JSON.stringify({data: [alertTwo], pagination: {limit: 1, offset: 1, has_more: false}}), {status: 200}));
    vi.stubGlobal('fetch', fetchMock);
    const {listAlerts} = await import('../services/alertsRepository');
    const result = await listAlerts();
    expect(result).toMatchObject({alerts: [alertOne, alertTwo], source: 'api'});
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      '/api/alerts?limit=100&offset=0',
      '/api/alerts?limit=100&offset=1',
    ]);
  });

  it('envia os filtros de câmera e intervalo de data para a API', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({data: [alertOne], pagination: {limit: 100, offset: 0, has_more: false}}), {status: 200}));
    vi.stubGlobal('fetch', fetchMock);
    const {listAlerts} = await import('../services/alertsRepository');
    const result = await listAlerts({cameraId: '2', date: '2026-11-15'});
    const url = new URL(String(fetchMock.mock.calls[0][0]), 'http://localhost');
    expect(url.searchParams.get('camera_id')).toBe('2');
    expect(url.searchParams.get('from')).toBe('2026-11-15');
    expect(url.searchParams.get('to')).toBe('2026-11-16');
    expect(result.filtersAppliedByApi).toBe(true);
  });

  it('usa exemplos identificados quando a rota não existe', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({error: {code: 'not_found'}}), {status: 404})));
    const {listAlerts} = await import('../services/alertsRepository');
    const result = await listAlerts({cameraId: '2'});
    expect(result).toMatchObject({source: 'demo', filtersAppliedByApi: false, notice: expect.any(String)});
    expect(result.alerts.length).toBeGreaterThan(0);
  });

  it('mantém 401 como erro de autorização e falhas de rede como erro de conexão', async () => {
    const {listAlerts} = await import('../services/alertsRepository');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('{}', {status: 401})));
    await expect(listAlerts()).rejects.toMatchObject({kind: 'unauthorized', status: 401});
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network down')));
    await expect(listAlerts()).rejects.toMatchObject({kind: 'network'});
  });
});
