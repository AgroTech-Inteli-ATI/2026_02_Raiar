BEGIN;

-- A observação espacial opcional já é persistida com a análise no JSONB payload.
CREATE INDEX analysis_map_times_idx ON public.analysis (aviary_id, captured_at DESC)
  WHERE captured_at IS NOT NULL;
CREATE INDEX analysis_map_camera_idx ON public.analysis (aviary_id, camera_id, captured_at DESC, processed_at DESC, id DESC)
  WHERE captured_at IS NOT NULL;

COMMIT;
