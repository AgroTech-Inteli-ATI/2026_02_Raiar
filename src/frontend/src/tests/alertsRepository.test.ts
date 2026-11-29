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
});
