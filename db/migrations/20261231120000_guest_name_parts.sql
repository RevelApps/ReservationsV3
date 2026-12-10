-- migrate:up
-- FEAT-023 (register DR-160 b): the quick reservation panel asks a salutation
-- (Mr, Mrs, Fam., Company), a first name, a last name and, for a company, the
-- company name. They are kept beside the existing full name, which stays the
-- name every other part of the product reads, searches and sends: when the
-- parts are given the server writes `first last` into it. Expand only:
-- nullable columns, nothing is rewritten, old rows have no parts.

ALTER TABLE guest
  ADD COLUMN salutation text,
  ADD COLUMN first_name text,
  ADD COLUMN last_name text,
  ADD COLUMN company_name text,
  ADD CONSTRAINT guest_salutation_check CHECK (salutation IS NULL OR salutation IN ('mr', 'mrs', 'family', 'company')),
  ADD CONSTRAINT guest_first_name_check CHECK (first_name IS NULL OR (first_name = btrim(first_name) AND length(first_name) BETWEEN 1 AND 100)),
  ADD CONSTRAINT guest_last_name_check CHECK (last_name IS NULL OR (last_name = btrim(last_name) AND length(last_name) BETWEEN 1 AND 200)),
  ADD CONSTRAINT guest_company_name_check CHECK (company_name IS NULL OR (company_name = btrim(company_name) AND length(company_name) BETWEEN 1 AND 200));
COMMENT ON COLUMN guest.salutation IS 'FEAT-023: mr, mrs, family or company; null = none. Display only.';
COMMENT ON COLUMN guest.first_name IS 'FEAT-023: the first name when given apart; name holds the full name.';
COMMENT ON COLUMN guest.last_name IS 'FEAT-023: the last name when given apart; name holds the full name.';
COMMENT ON COLUMN guest.company_name IS 'FEAT-023: the company of a business guest (salutation company).';

ALTER TABLE reservation
  ADD COLUMN guest_salutation text,
  ADD COLUMN guest_first_name text,
  ADD COLUMN guest_last_name text,
  ADD COLUMN guest_company_name text,
  ADD CONSTRAINT reservation_guest_salutation_check CHECK (guest_salutation IS NULL OR guest_salutation IN ('mr', 'mrs', 'family', 'company')),
  ADD CONSTRAINT reservation_guest_first_name_check CHECK (guest_first_name IS NULL OR (guest_first_name = btrim(guest_first_name) AND length(guest_first_name) BETWEEN 1 AND 100)),
  ADD CONSTRAINT reservation_guest_last_name_check CHECK (guest_last_name IS NULL OR (guest_last_name = btrim(guest_last_name) AND length(guest_last_name) BETWEEN 1 AND 200)),
  ADD CONSTRAINT reservation_guest_company_name_check CHECK (guest_company_name IS NULL OR (guest_company_name = btrim(guest_company_name) AND length(guest_company_name) BETWEEN 1 AND 200));
COMMENT ON COLUMN reservation.guest_salutation IS 'FEAT-023: the contact''s salutation on this booking (mr, mrs, family, company).';
COMMENT ON COLUMN reservation.guest_first_name IS 'FEAT-023: the contact''s first name on this booking; guest_name holds the full name.';
COMMENT ON COLUMN reservation.guest_last_name IS 'FEAT-023: the contact''s last name on this booking; guest_name holds the full name.';
COMMENT ON COLUMN reservation.guest_company_name IS 'FEAT-023: the company on this booking (salutation company).';

-- migrate:down
ALTER TABLE reservation
  DROP COLUMN guest_company_name,
  DROP COLUMN guest_last_name,
  DROP COLUMN guest_first_name,
  DROP COLUMN guest_salutation;
ALTER TABLE guest
  DROP COLUMN company_name,
  DROP COLUMN last_name,
  DROP COLUMN first_name,
  DROP COLUMN salutation;
