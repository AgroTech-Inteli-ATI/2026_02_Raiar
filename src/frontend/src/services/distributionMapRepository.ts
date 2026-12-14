import {ApiRequestError, getAllPages, isApiConfigured} from './apiClient';
import type {CameraRecord} from './dashboardRepository';

export type ConcentrationBand = 'baixa' | 'média' | 'alta';
export type CameraDistributionSummary = {
  camera_id: number;
  average_visible_birds: number;
  valid_analysis_count: number;
  last_analysis_at: string;
  concentration: ConcentrationBand;
};
export type CameraMapItem = {
  camera: CameraRecord;
  concentration?: ConcentrationBand;
  validAnalysisCount?: number;
  lastAnalysisAt?: string;
};
export type MapSnapshot = {items: CameraMapItem[]; source: 'example' | 'api'};

function exampleMap(cameras: CameraRecord[]): MapSnapshot {
  const levels: ConcentrationBand[] = ['baixa', 'média', 'alta'];
  return {
    source: 'example',
    items: cameras.map((camera, index) => ({camera, concentration: levels[index % levels.length]})),
  };
}

function isDistributionSummary(value: unknown): value is CameraDistributionSummary {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return Number.isInteger(item.camera_id)
    && typeof item.average_visible_birds === 'number'
    && typeof item.valid_analysis_count === 'number'
    && typeof item.last_analysis_at === 'string'
    && ['baixa', 'média', 'alta'].includes(String(item.concentration));
}

export async function loadCameraMap(cameras: CameraRecord[]): Promise<MapSnapshot> {
  if (!isApiConfigured) return exampleMap(cameras);
  try {
    const summaries = await getAllPages<CameraDistributionSummary>('/distribution/cameras');
    if (!summaries.every(isDistributionSummary)) {
      throw new ApiRequestError('O serviço enviou o mapa em formato inesperado.', 'request');
    }
    const byCamera = new Map(summaries.map((summary) => [summary.camera_id, summary]));
    return {
      source: 'api',
      items: cameras.map((camera) => {
        const summary = byCamera.get(camera.id);
        return summary ? {
          camera,
          concentration: summary.concentration,
          validAnalysisCount: summary.valid_analysis_count,
          lastAnalysisAt: summary.last_analysis_at,
        } : {camera};
      }),
    };
  } catch (error) {
    if (error instanceof ApiRequestError && error.kind === 'not-found') return exampleMap(cameras);
    throw error;
  }
}
