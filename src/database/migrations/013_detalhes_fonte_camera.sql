BEGIN;

ALTER TABLE public.camera_source
  ADD COLUMN custom_name text CHECK (custom_name IS NULL OR length(btrim(custom_name)) BETWEEN 1 AND 255),
  ADD COLUMN model text CHECK (model IS NULL OR length(btrim(model)) BETWEEN 1 AND 255);

COMMIT;
