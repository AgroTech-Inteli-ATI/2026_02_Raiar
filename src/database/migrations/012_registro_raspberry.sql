BEGIN;
CREATE TABLE backend_internal.raspberry_registration_token (
  raspberry_id integer PRIMARY KEY REFERENCES public.raspberry(id),
  token_hash text NOT NULL UNIQUE,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE backend_internal.raspberry_registration_token FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON TABLE backend_internal.raspberry_registration_token FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON TABLE backend_internal.raspberry_registration_token FROM authenticated;
  END IF;
END $$;
COMMIT;
