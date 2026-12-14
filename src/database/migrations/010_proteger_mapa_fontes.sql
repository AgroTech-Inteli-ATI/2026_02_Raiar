BEGIN;

ALTER TABLE public.camera_source ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.aviary_map_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.camera_source, public.aviary_map_config FROM PUBLIC;
REVOKE ALL ON SEQUENCE public.camera_source_id_seq FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON TABLE public.camera_source, public.aviary_map_config FROM anon;
    REVOKE ALL ON SEQUENCE public.camera_source_id_seq FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON TABLE public.camera_source, public.aviary_map_config FROM authenticated;
    REVOKE ALL ON SEQUENCE public.camera_source_id_seq FROM authenticated;
  END IF;
END;
$$;

COMMIT;
