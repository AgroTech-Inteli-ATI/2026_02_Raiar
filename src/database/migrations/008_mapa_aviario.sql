BEGIN;

CREATE TABLE public.aviary_map_config (
  aviary_id integer PRIMARY KEY REFERENCES public.aviary(id),
  config jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMIT;
