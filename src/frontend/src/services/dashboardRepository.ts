import {getAllPages, getJson} from './apiClient';

export type CameraRecord = {
  id: number;
  name: string | null;
  raspberry_id: number;
  aviary_id: number;
  active: boolean;
};

export type AviaryRecord = {
  id: number;
  name: string;
  number: number;
};

export async function listCameras() {
  return getAllPages<CameraRecord>('/cameras');
}

export async function listAviaries() {
  return getAllPages<AviaryRecord>('/aviaries');
}

export async function checkApiHealth() {
  try {
    const result = await getJson<{status?: string}>('/health');
    return result?.status === 'ok';
  } catch {
    return false;
  }
}
