BEGIN;
ALTER TABLE public.aviary ADD COLUMN map_hidden boolean NOT NULL DEFAULT false;
CREATE TABLE backend_internal.detached_camera_source (
  camera_id integer PRIMARY KEY REFERENCES public.camera(id),
  source_id integer NOT NULL REFERENCES public.camera_source(id),
  config_entry jsonb
);
CREATE TABLE backend_internal.hidden_aviary_camera (
  aviary_id integer NOT NULL REFERENCES public.aviary(id),
  camera_id integer NOT NULL REFERENCES public.camera(id),
  source_id integer NOT NULL REFERENCES public.camera_source(id),
  PRIMARY KEY (aviary_id,camera_id)
);
COMMIT;
