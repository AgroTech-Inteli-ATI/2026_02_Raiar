import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen} from '@testing-library/react';

async function renderDashboard() {
  const {default: DashboardPage} = await import('../App');
  return render(<DashboardPage />);
}

function selectTab(name: string) {
  fireEvent.click(screen.getByRole('tab', {name}));
}

describe('painel em modo demonstrativo', () => {
  beforeEach(() => {
    cleanup();
    document.body.replaceChildren();
    vi.resetModules();
    vi.unstubAllEnvs();
    vi.stubEnv('VITE_API_BASE_URL', '   ');
    vi.stubGlobal('fetch', vi.fn());
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.doUnmock('../services/alertsRepository');
    vi.doUnmock('../services/metricsRepository');
    vi.unstubAllGlobals();
  });

  it('navega entre abas com setas e mantém o foco na aba ativa', async () => {
    await renderDashboard();
    const alertsTab = screen.getByRole('tab', {name: 'Alertas'});
    alertsTab.focus();
    fireEvent.keyDown(alertsTab, {key: 'ArrowRight'});
    expect(screen.getByRole('tab', {name: 'Configuração'}).getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(screen.getByRole('tab', {name: 'Configuração'}));
    fireEvent.keyDown(screen.getByRole('tab', {name: 'Configuração'}), {key: 'End'});
    expect(screen.getByRole('tab', {name: 'Mapa do aviário'}).getAttribute('aria-selected')).toBe('true');
  });

  it('filtra exemplos de alerta por câmera e data', async () => {
    await renderDashboard();
    expect(await screen.findAllByText('Possível amontoamento')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Filtrar alertas por câmera'), {target: {value: '2'}});
    expect(screen.getByText('Aves sobrepostas')).toBeTruthy();
    expect(screen.queryByText('Possível amontoamento')).toBeNull();
    fireEvent.change(screen.getByLabelText('Filtrar alertas por data'), {target: {value: '2020-01-01'}});
    expect(screen.getByText('Nenhum alerta encontrado')).toBeTruthy();
  });

  it('não faz chamadas de rede nas abas demonstrativas', async () => {
    await renderDashboard();
    await screen.findAllByText('Possível amontoamento');
    selectTab('Configuração');
    await screen.findByText('Valores de exemplo. Os dados reais dependem de uma rota de métricas no monitoramento.');
    selectTab('Mapa do aviário');
    await screen.findByText('Níveis de exemplo. A consulta real depende da rota de distribuição no monitoramento.');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('mostra erro de alertas e ação para tentar novamente', async () => {
    vi.doMock('../services/alertsRepository', () => ({
      listAlerts: vi.fn().mockRejectedValue(new Error('Falha de demonstração')),
    }));
    await renderDashboard();
    expect((await screen.findByRole('alert')).textContent).toContain('Falha de demonstração');
    expect(screen.getByRole('button', {name: 'Tentar novamente'})).toBeTruthy();
  });

  it('guarda seleção de câmera apenas como preferência no navegador', async () => {
    await renderDashboard();
    selectTab('Configuração');
    const checkbox = (await screen.findAllByRole('checkbox', {name: /Incluir no meu acompanhamento/}))[0];
    expect((checkbox as HTMLInputElement).checked).toBe(true);
    fireEvent.click(checkbox);
    expect((checkbox as HTMLInputElement).checked).toBe(false);
    expect(window.localStorage.getItem('raiar.dashboard.selectedCameras')).toBe('[2,3]');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('exibe cartões de métricas e explicações acessíveis por teclado', async () => {
    await renderDashboard();
    selectTab('Configuração');
    const card = await screen.findByText('Temperatura do Raspberry');
    expect(card.closest('article')?.textContent).toContain('Valor de exemplo');
    const info = screen.getByLabelText('Sobre Temperatura do Raspberry');
    expect(info.tagName).toBe('SUMMARY');
    info.focus();
    expect(document.activeElement).toBe(info);
    fireEvent.click(info);
    expect(screen.getByText('Mostra o calor medido no Raspberry Pi. Uma coleta antiga aparece como desatualizada.')).toBeTruthy();
    expect(screen.getByText(/Referência provisória: até 69 °C/)).toBeTruthy();
  });

  it('exibe grade esquemática do mapa com legenda e níveis de exemplo', async () => {
    await renderDashboard();
    selectTab('Mapa do aviário');
    expect(await screen.findByRole('list', {name: 'Distribuição esquemática por câmera'})).toBeTruthy();
    expect(screen.getByText('Nível baixa')).toBeTruthy();
    expect(screen.getByText('Nível média')).toBeTruthy();
    expect(screen.getByText('Nível alta')).toBeTruthy();
    expect(screen.getByText('Legenda')).toBeTruthy();
  });

  it('marca métricas antigas como desatualizadas', async () => {
    const oldTimestamp = '2020-01-01T00:00:00.000Z';
    vi.doMock('../services/metricsRepository', () => ({
      METRIC_STALE_AFTER_MS: 300_000,
      loadMetrics: vi.fn().mockResolvedValue({
        raspberry: {source: 'example', value: {collected_at: oldTimestamp, temperature_c: 54, cpu_usage_pct: 37, memory_used_bytes: 1_200_000_000, memory_total_bytes: 4_000_000_000}},
        model: {source: 'example', value: {measured_at: oldTimestamp, model_version: 'exemplo', inference_latency_p95_ms: 185, processed_fps: 4.8, target_fps: 5}},
      }),
    }));
    await renderDashboard();
    selectTab('Configuração');
    expect(await screen.findAllByText('Desatualizado')).toHaveLength(5);
  });
});
