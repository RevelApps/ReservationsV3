-- DR-192 (FEAT-029 data model, DR-181): a guest's allergies, in a table of
-- their own so that no ordinary query of guests reads them. Health data
-- (GDPR art. 9): shown only in the guest detail, never in a summary, list,
-- search, the organisation data ZIP, a log, an audit value, an AI request,
-- marketing or a report. `allergens` holds keys of the 14 EU allergens
-- (EU 1169/2011 Annex II); `text` the rest as written. An import writes a row
-- only with the dry run's dietary permission and leaves it unconfirmed
-- (`confirmed_at` null): "from the source, not checked with the guest".
-- Decision by Alex (owner), 20 Dec 2026: allergies imported from Zenchef
-- before the DR-09 legal review, behind the dry-run dietary permission.
-- Reversible: down drops the table.

-- migrate:up
CREATE TABLE guest_allergy (
  guest_id uuid NOT NULL,
  organisation_id uuid NOT NULL,
  allergens text[] NOT NULL DEFAULT '{}',
  text text,
  source text NOT NULL,
  import_job_id uuid,
  confirmed_at timestamptz,
  confirmed_by uuid,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT guest_allergy_pkey PRIMARY KEY (guest_id),
  CONSTRAINT guest_allergy_guest_fkey FOREIGN KEY (organisation_id, guest_id)
    REFERENCES guest (organisation_id, id) ON DELETE RESTRICT,
  CONSTRAINT guest_allergy_import_job_fkey FOREIGN KEY (import_job_id) REFERENCES import_job (id) ON DELETE SET NULL,
  CONSTRAINT guest_allergy_confirmed_by_fkey FOREIGN KEY (confirmed_by) REFERENCES user_ (id) ON DELETE SET NULL,
  CONSTRAINT guest_allergy_allergens_check CHECK (allergens <@ ARRAY['gluten', 'crustaceans', 'eggs', 'fish',
    'peanuts', 'soybeans', 'milk', 'nuts', 'celery', 'mustard', 'sesame', 'sulphites', 'lupin', 'molluscs']::text[]),
  CONSTRAINT guest_allergy_text_check CHECK (text IS NULL OR (length(text) BETWEEN 1 AND 2000)),
  CONSTRAINT guest_allergy_not_empty_check CHECK (cardinality(allergens) > 0 OR text IS NOT NULL),
  CONSTRAINT guest_allergy_source_check CHECK (source IN ('import', 'staff')),
  CONSTRAINT guest_allergy_import_check CHECK (source <> 'import' OR import_job_id IS NOT NULL OR confirmed_at IS NOT NULL),
  CONSTRAINT guest_allergy_confirmed_check CHECK ((confirmed_at IS NULL) = (confirmed_by IS NULL)),
  CONSTRAINT guest_allergy_version_check CHECK (version >= 1)
);
COMMENT ON TABLE guest_allergy IS
  'A guest''s allergies (DR-192, FEAT-029; health data): detail view only. Scope: organisation_id.';
CREATE INDEX guest_allergy_organisation_idx ON guest_allergy (organisation_id);
CREATE INDEX guest_allergy_import_job_idx ON guest_allergy (import_job_id) WHERE import_job_id IS NOT NULL;
CREATE INDEX guest_allergy_confirmed_by_idx ON guest_allergy (confirmed_by) WHERE confirmed_by IS NOT NULL;
ALTER TABLE guest_allergy ENABLE ROW LEVEL SECURITY;
CREATE POLICY guest_allergy_tenant_isolation ON guest_allergy
  USING (organisation_id = app_current_organisation_id())
  WITH CHECK (organisation_id = app_current_organisation_id());

-- migrate:down
DROP TABLE guest_allergy;
