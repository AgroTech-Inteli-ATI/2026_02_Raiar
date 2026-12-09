import {ApiRequestError, getJson, isApiConfigured} from './apiClient';

export type RaspberryMetrics = {
  collected_at: string;
  temperature_c: number;
  cpu_usage_pct: number;
  memory_used_bytes: number;
  memory_total_bytes: number;
};

export type ModelMetrics = {
  measured_at: string;
  model_version: string;
  inference_latency_p95_ms: number;
  processed_fps: number;
  target_fps: number;
};

export type MetricSource<T> = {value: T; source: 'example' | 'api'};
export type MetricsSnapshot = {
  raspberry: MetricSource<RaspberryMetrics>;
  model: MetricSource<ModelMetrics>;
};

export const METRIC_STALE_AFTER_MS = 5 * 60 * 1000;

function exampleMetrics(): MetricsSnapshot {
  const now = new Date().toISOString();
  return {
    raspberry: {source: 'example', value: {collected_at: now, temperature_c: 54, cpu_usage_pct: 37, memory_used_bytes: 1_200_000_000, memory_total_bytes: 4_000_000_000}},
    model: {source: 'example', value: {measured_at: now, model_version: 'exemplo', inference_latency_p95_ms: 185, processed_fps: 4.8, target_fps: 5}},
  };
}

function isRaspberryMetrics(value: unknown): value is RaspberryMetrics {
  if (!value || typeof value !== 'object') return false;
  const metrics = value as Record<string, unknown>;
  return typeof metrics.collected_at === 'string'
    && ['temperature_c', 'cpu_usage_pct', 'memory_used_bytes', 'memory_total_bytes'].every((key) => typeof metrics[key] === 'number' && Number.isFinite(metrics[key]));
}

function isModelMetrics(value: unknown): value is ModelMetrics {
  if (!value || typeof value !== 'object') return false;
  const metrics = value as Record<string, unknown>;
  return typeof metrics.measured_at === 'string'
    && typeof metrics.model_version === 'string'
    && ['inference_latency_p95_ms', 'processed_fps', 'target_fps'].every((key) => typeof metrics[key] === 'number' && Number.isFinite(metrics[key]));
}

async function loadMetric<T>(path: string, isValid: (value: unknown) => value is T): Promise<MetricSource<T> | null> {
  try {
    const result: unknown = await getJson<unknown>(path);
    if (!isValid(result)) throw new ApiRequestError('O serviço enviou métricas em formato inesperado.', 'request');
    return {value: result, source: 'api'};
  } catch (error) {
    if (error instanceof ApiRequestError && error.kind === 'not-found') return null;
    throw error;
  }
}

export async function loadMetrics(): Promise<MetricsSnapshot> {
  const examples = exampleMetrics();
  if (!isApiConfigured) return examples;
  const [raspberry, model] = await Promise.all([
    loadMetric('/raspberry/metrics', isRaspberryMetrics),
    loadMetric('/model/metrics', isModelMetrics),
  ]);
  return {
    raspberry: raspberry ?? examples.raspberry,
    model: model ?? examples.model,
  };
}
