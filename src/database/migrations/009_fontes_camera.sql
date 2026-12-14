BEGIN;

CREATE TABLE public.camera_source (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  raspberry_id integer NOT NULL REFERENCES public.raspberry(id),
  source_key text NOT NULL CHECK (length(source_key) BETWEEN 1 AND 200),
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 255),
  origin text NOT NULL CHECK (origin IN ('device','example')),
  available boolean NOT NULL DEFAULT true,
  last_seen timestamptz NOT NULL DEFAULT now(),
  camera_id integer UNIQUE REFERENCES public.camera(id),
  UNIQUE (raspberry_id, source_key)
);

COMMIT;
