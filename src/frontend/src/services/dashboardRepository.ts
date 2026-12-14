import {getAllPages, getJson, writeJson} from './apiClient';

export type CameraRecord = {
  id: number;
  name: string | null;
  raspberry_id: number;
  aviary_id: number;
  active?: boolean;
};

export type AviaryRecord = {
  id: number;
  name: string;
  number: number;
};
export type RaspberryRecord = {id:number;name:string;active:boolean};
export type CameraHealth = 'healthy'|'no_frames'|'node_unreachable'|'unknown'|'example';
export type CameraSource = {id:number;raspberry_id:number;source_key:string;label:string;model?:string | null;origin:'device'|'example';last_seen?:string;health_status?:CameraHealth};
export type ConfiguredCamera = {id:number;name:string | null;model:string | null;aviary_id:number;aviary_name:string;raspberry_id:number;device_name:string;source_id:number | null;source_key:string | null;origin:'device'|'example' | null;last_seen:string | null;source_status:'unknown'|'example'|'available'|'offline';health_status?:CameraHealth};

export const listRaspberries = async () => (await getAllPages<RaspberryRecord>('/raspberries')).filter(item => item.active);
export const createAviary = (name:string,number:number,type:'rearing'|'normal') =>
  writeJson<AviaryRecord>('/aviaries',{name,number,type});
export const createCamera = (name:string,aviary_id:number,raspberry_id:number) =>
  writeJson<CameraRecord>('/cameras',{name,aviary_id,raspberry_id});
export const listAvailableCameraSources = () => getAllPages<CameraSource>('/camera-sources');
export const listUnpositionedCameraSources = () => getAllPages<CameraSource>('/camera-sources?include_offline=true');
export const updateCameraSource = (id:number,change:{name?:string;model?:string | null}) => writeJson<CameraSource>(`/camera-sources/${id}`,change,'PATCH');
export const associateCameraSource = (id:number,aviary_id:number) =>
  writeJson<{camera:CameraRecord;source:Pick<CameraSource,'id'|'origin'|'source_key'>}>(`/camera-sources/${id}/associate`,{aviary_id});
export const unassignCamera = (id:number) => writeJson<{source:CameraSource | null}>(`/cameras/${id}/unassign`,{});
export const restoreCamera = (id:number,source_id:number | null) => writeJson(`/cameras/${id}/restore`,{source_id});
export const setAviaryMapVisibility = (id:number,visible:boolean) => writeJson(`/aviaries/${id}/map-visibility`,{visible});
export const listConfiguredCameras = () => getAllPages<ConfiguredCamera>('/camera-status');
export const updateCameraDetails = (id:number,change:{name?:string;model?:string | null}) => writeJson<CameraRecord>(`/cameras/${id}`,change,'PATCH');

export async function listCameras() {
  return getAllPages<CameraRecord>('/cameras');
}

export async function listAviaries() {
  return getAllPages<AviaryRecord>('/aviaries?map_hidden=false');
}

export async function checkApiHealth() {
  try {
    const result = await getJson<{status?: string}>('/health');
    return result?.status === 'ok';
  } catch {
    return false;
  }
}
