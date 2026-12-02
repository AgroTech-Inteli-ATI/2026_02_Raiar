-- Guarda intervalos [início, fim) sem inventar o passado de câmeras existentes.
BEGIN;
LOCK TABLE public.camera IN SHARE ROW EXCLUSIVE MODE;
ALTER TABLE backend_internal.detached_camera_source ALTER COLUMN source_id DROP NOT NULL;
ALTER TABLE backend_internal.hidden_aviary_camera ALTER COLUMN source_id DROP NOT NULL;
ALTER TABLE public.analysis ADD COLUMN camera_activation_status text NOT NULL DEFAULT 'legacy_unverified'
  CHECK (camera_activation_status IN ('matched', 'legacy_unverified', 'no_capture_time'));
CREATE TABLE backend_internal.camera_activation_period (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  camera_id integer NOT NULL REFERENCES public.camera(id),
  started_at timestamptz NOT NULL,
  ended_at timestamptz,
  origin text NOT NULL CHECK (origin IN ('activation', 'migration_snapshot')),
  CHECK (ended_at IS NULL OR ended_at >= started_at)
);
CREATE UNIQUE INDEX camera_activation_open ON backend_internal.camera_activation_period(camera_id) WHERE ended_at IS NULL;
CREATE INDEX camera_activation_lookup ON backend_internal.camera_activation_period(camera_id, started_at, ended_at);
INSERT INTO backend_internal.camera_activation_period(camera_id,started_at,origin)
  SELECT id,clock_timestamp(),'migration_snapshot' FROM public.camera WHERE active=true;
CREATE FUNCTION backend_internal.record_camera_activation()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, backend_internal AS $$
DECLARE changed_at timestamptz := clock_timestamp();
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.active THEN INSERT INTO backend_internal.camera_activation_period(camera_id,started_at,origin)
      VALUES (NEW.id,changed_at,'activation'); END IF;
  ELSIF NEW.active IS DISTINCT FROM OLD.active THEN
    IF NEW.active THEN
      INSERT INTO backend_internal.camera_activation_period(camera_id,started_at,origin) VALUES (NEW.id,changed_at,'activation');
    ELSE
      UPDATE backend_internal.camera_activation_period SET ended_at=changed_at WHERE camera_id=NEW.id AND ended_at IS NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER camera_activation_record AFTER INSERT OR UPDATE OF active ON public.camera
  FOR EACH ROW EXECUTE FUNCTION backend_internal.record_camera_activation();
REVOKE ALL ON TABLE backend_internal.camera_activation_period FROM PUBLIC;
REVOKE ALL ON FUNCTION backend_internal.record_camera_activation() FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON TABLE backend_internal.camera_activation_period FROM anon;
    REVOKE ALL ON FUNCTION backend_internal.record_camera_activation() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON TABLE backend_internal.camera_activation_period FROM authenticated;
    REVOKE ALL ON FUNCTION backend_internal.record_camera_activation() FROM authenticated;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN
    GRANT USAGE ON SCHEMA backend_internal TO service_role;
    GRANT SELECT ON TABLE backend_internal.camera_activation_period TO service_role;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.ingest_analyses(batch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
DECLARE
  item jsonb;
  item_id text;
  cam integer;
  av integer;
  lot integer;
  assignment integer;
  association_status text;
  activation_status text;
  captured timestamptz;
  camera_active boolean;
  device_active boolean;
  existing_payload jsonb;
  level record;
  accepted text[] := '{}';
  rejected jsonb := '[]'::jsonb;
BEGIN
  IF batch IS NULL OR batch->>'schema_version' IS DISTINCT FROM '1'
     OR jsonb_typeof(batch->'analyses') IS DISTINCT FROM 'array'
     OR jsonb_array_length(batch->'analyses') > 500 THEN
    RAISE EXCEPTION 'Lote invalido: esperado schema_version 1 e no maximo 500 analises.';
  END IF;

  FOR item IN SELECT * FROM jsonb_array_elements(batch->'analyses') LOOP
    item_id := item->>'analise_id';
    BEGIN
      SELECT payload INTO existing_payload FROM public.analysis WHERE id = item_id::uuid;
      IF FOUND THEN
        IF existing_payload = item THEN
          accepted := accepted || item_id;
        ELSE
          rejected := rejected || jsonb_build_object('id', item_id, 'reason', 'analise_id_conflitante');
        END IF;
        CONTINUE;
      END IF;

      cam := (item->>'camera_id')::integer;
      SELECT c.aviary_id, c.active, r.active INTO av, camera_active, device_active
        FROM public.camera c JOIN public.aviary a ON a.id = c.aviary_id
        JOIN public.raspberry r ON r.id = c.raspberry_id
        WHERE c.id = cam FOR SHARE OF c, r, a;
      IF NOT FOUND THEN
        rejected := rejected || jsonb_build_object('id', item_id, 'reason', 'camera_nao_cadastrada');
        CONTINUE;
      END IF;
      IF NOT device_active THEN
        rejected := rejected || jsonb_build_object('id', item_id, 'reason', 'dispositivo_inativo');
        CONTINUE;
      END IF;
      IF item->>'capturado_em' IS NOT NULL
         AND item->>'capturado_em' !~ '(Z|[+-][0-9]{2}:[0-9]{2})$' THEN
        rejected := rejected || jsonb_build_object('id', item_id, 'reason', 'capturado_em_invalido');
        CONTINUE;
      END IF;
      captured := (item->>'capturado_em')::timestamptz;
      IF captured IS NULL THEN
        activation_status := 'no_capture_time';
      ELSIF EXISTS (SELECT 1 FROM backend_internal.camera_activation_period h
          WHERE h.camera_id=cam AND h.started_at <= captured AND (h.ended_at IS NULL OR captured < h.ended_at)) THEN
        activation_status := 'matched';
      ELSE
        activation_status := 'legacy_unverified';
      END IF;
      -- Antes da migração não havia histórico; aceita-se a fila antiga sem afirmar a data de ativação.
      IF (NOT camera_active OR EXISTS (SELECT 1 FROM backend_internal.camera_activation_period h
          WHERE h.camera_id=cam AND h.ended_at IS NOT NULL)) AND activation_status <> 'matched'
         AND NOT (captured IS NOT NULL AND EXISTS (SELECT 1 FROM backend_internal.camera_activation_period h
           WHERE h.camera_id=cam AND h.origin='migration_snapshot' AND captured < h.started_at)) THEN
        rejected := rejected || jsonb_build_object('id', item_id, 'reason', 'camera_inativa');
        CONTINUE;
      END IF;

      lot := NULL;
      assignment := NULL;
      IF captured IS NULL THEN
        association_status := 'no_capture_time';
      ELSE
        SELECT h.id, h.lot_id INTO assignment, lot FROM public.aviary_lot_assignment h
          WHERE h.aviary_id = av AND h.started_at <= captured
            AND (h.ended_at IS NULL OR captured < h.ended_at);
        association_status := CASE WHEN FOUND THEN 'matched' ELSE 'no_occupancy' END;
      END IF;
      IF lot IS NOT NULL AND item->>'lote_id' IS NOT NULL
         AND item->>'lote_id' <> lot::text THEN
        rejected := rejected || jsonb_build_object('id', item_id, 'reason', 'lote_divergente');
        CONTINUE;
      END IF;

      INSERT INTO public.analysis (
        id, camera_id, aviary_id, lot_id, lot_assignment_id, lot_association_status, camera_activation_status,
        frame_id, captured_at, processed_at, status,
        status_reason, visible_birds, assigned_total, unassigned_birds, model_version, payload
      ) VALUES (
        item_id::uuid, cam, av, lot, assignment, association_status, activation_status, item->>'quadro_id', captured,
        (item->>'processado_em')::timestamptz, item->>'status', item->>'motivo_status',
        (item->>'quantidade_aves_visiveis')::integer,
        (item->>'total_atribuido_quadro')::integer,
        (item->>'quantidade_sem_nivel')::integer, item->>'modelo_versao', item
      ) ON CONFLICT (id) DO UPDATE SET id = EXCLUDED.id
        WHERE analysis.payload = EXCLUDED.payload;
      IF NOT FOUND THEN
        rejected := rejected || jsonb_build_object('id', item_id, 'reason', 'analise_id_conflitante');
        CONTINUE;
      END IF;

      FOR level IN
        SELECT key AS level_id, value AS bird_count
        FROM jsonb_each(COALESCE(item->'contagens_por_nivel', '{}'::jsonb))
      LOOP
        INSERT INTO public.analysis_level_count (analysis_id, level_id, bird_count, percent)
        VALUES (
          item_id::uuid, level.level_id,
          CASE WHEN jsonb_typeof(level.bird_count) = 'number'
            THEN (level.bird_count #>> '{}')::integer END,
          CASE WHEN jsonb_typeof(item->'percentuais_por_nivel'->level.level_id) = 'number'
            THEN (item->'percentuais_por_nivel'->>level.level_id)::numeric END
        ) ON CONFLICT (analysis_id, level_id) DO NOTHING;
      END LOOP;
      accepted := accepted || item_id;
    EXCEPTION WHEN others THEN
      rejected := rejected || jsonb_build_object('id', item_id, 'reason', 'item_invalido');
    END;
  END LOOP;
  RETURN jsonb_build_object('accepted_analysis_ids', to_jsonb(accepted), 'rejected', rejected);
END;
$$;

COMMIT;
