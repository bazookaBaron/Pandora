-- 80_leads.sql : hiring contacts for signed-in users (NOT applied automatically; apply by hand, idempotent).
--
-- Reads crawler.company_contact (written by the crawler). Only the site server (service_role) may call these functions.
-- Lists never return an email address, a LinkedIn link, a full name or a source link: only lead_reveal does, one contact at
-- a time, inside a daily limit. Phone numbers are never read here.
--
-- ORDER: create the view crawler.company_pay_shown first (crawler repo: src/pgpipe/sql/company_pay_shown.sql); without it this
-- file stops at lead_list. Pay is read only from that view: it holds the display rules (too few people, old figures, estimates)
-- and the words that say where a figure comes from. Never read crawler.company_pay here.
--
-- Held back (not listed, not counted, not revealed), unless p_eu_personal is true (LEADS_EU_PERSONAL=1, off by default):
--   people (not shared mailboxes) in any country other than US and IN.
-- Held back always: people with no known country, unless their company clearly hires outside Europe only.
-- Removal requests: SELECT public.lead_suppress('email' | 'linkedin' | 'domain' | 'company' | 'contact', '<value>', '<note>');
-- the address itself is not kept, only its SHA-256.

CREATE TABLE IF NOT EXISTS public.lead_suppressions (
  kind        text NOT NULL CHECK (kind IN ('email', 'linkedin', 'domain', 'company', 'contact')),
  value       text NOT NULL,
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (kind, value)
);

CREATE TABLE IF NOT EXISTS public.lead_reveals (
  user_id      uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  contact_id   bigint NOT NULL,
  revealed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, contact_id)
);
CREATE INDEX IF NOT EXISTS lead_reveals_user_time ON public.lead_reveals (user_id, revealed_at);

-- lead_key, lead_allowed, lead_filtered and lead_mask have no SET search_path on purpose: with it Postgres cannot inline them
-- (0.7 s a call instead of a few ms). They run with the caller's rights, inside functions that do set it.

-- The stored form of a removal value.
CREATE OR REPLACE FUNCTION public.lead_key(p_kind text, p_value text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_kind
    WHEN 'email' THEN encode(sha256(convert_to(lower(btrim(p_value)), 'UTF8')), 'hex')
    WHEN 'linkedin' THEN encode(sha256(convert_to(
      rtrim(regexp_replace(regexp_replace(lower(btrim(p_value)), '^(https?://)?([a-z]{2,3}\.)?', ''), '[?#].*$', ''), '/'), 'UTF8')), 'hex')
    WHEN 'domain' THEN regexp_replace(lower(btrim(p_value)), '^(https?://)?(www\.)?@?|/.*$', '', 'g')
    ELSE lower(btrim(p_value)) END
$$;

CREATE OR REPLACE FUNCTION public.lead_suppress(p_kind text, p_value text, p_note text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF coalesce(btrim(p_value), '') = '' THEN RAISE EXCEPTION 'lead_suppress: empty value'; END IF;
  INSERT INTO public.lead_suppressions (kind, value, note) VALUES (p_kind, public.lead_key(p_kind, p_value), p_note) ON CONFLICT DO NOTHING;
  -- ids change when the crawler reloads a contact, so its address and profile are blocked too
  IF p_kind = 'contact' THEN
    INSERT INTO public.lead_suppressions (kind, value, note)
    SELECT k.kind, public.lead_key(k.kind, k.v), p_note
      FROM crawler.company_contact c, LATERAL (VALUES ('email', c.email), ('linkedin', c.linkedin_url)) k(kind, v)
     WHERE c.id::text = btrim(p_value) AND k.v IS NOT NULL
    ON CONFLICT DO NOTHING;
  END IF;
END $$;

-- Every contact that may be shown at all. The one place that decides it: list, counts and reveal all read this.
CREATE OR REPLACE FUNCTION public.lead_allowed(p_eu_personal boolean)
RETURNS TABLE (id bigint, company_slug text, shared boolean, type text, families text[], region text, region_basis text,
               email text, name text, title text, linkedin_url text, source text, source_url text, confidence smallint, seen_at date)
LANGUAGE sql STABLE AS $$
  WITH hiring AS (
    SELECT h.company_slug, bool_or(h.country = 'EU') AS eu, bool_or(h.country IN ('US', 'IN')) AS outside,
           CASE WHEN count(DISTINCT h.country) = 1 THEN min(h.country) END AS only_country
      FROM crawler.company_hiring h WHERE h.open_jobs > 0 GROUP BY 1
  ), blocked AS (SELECT s.kind, s.value FROM public.lead_suppressions s),
  blocked_domain AS MATERIALIZED (SELECT s.value FROM public.lead_suppressions s WHERE s.kind = 'domain')
  SELECT c.id, c.company_slug, c.contact_kind = 'shared',
         CASE WHEN c.contact_kind = 'shared' THEN 'shared' WHEN c.hr_role IN ('talent', 'tech_recruiter') THEN 'recruiter'
              WHEN c.hr_role IN ('hr', 'hr_head', 'campus') THEN c.hr_role ELSE 'other' END,
         coalesce(c.hires_for, c.company_hires_for, '{}'),
         r.region, CASE WHEN c.country IS NOT NULL THEN 'contact' WHEN r.region IS NOT NULL THEN 'company' END,
         c.email, c.name, c.title, c.linkedin_url, c.source, c.source_url, c.confidence, c.seen_at
    FROM crawler.company_contact c
    LEFT JOIN hiring h ON h.company_slug = c.company_slug
    LEFT JOIN crawler.company co ON co.slug = c.company_slug
    CROSS JOIN LATERAL (SELECT CASE WHEN coalesce(c.country, h.only_country) IN ('US', 'IN', 'EU') THEN coalesce(c.country, h.only_country) END AS region,
                               lower(split_part(c.email, '@', 2)) AS mail_domain) r
   WHERE c.outreach_status IS DISTINCT FROM 'do_not_contact'
     AND (c.contact_kind = 'shared'
          OR c.country IN ('US', 'IN')
          OR (c.country IS NOT NULL AND p_eu_personal)
          OR (c.country IS NULL AND h.outside AND NOT h.eu
              AND NOT EXISTS (SELECT 1 FROM (VALUES (r.mail_domain), (lower(co.domain)), (public.lead_key('domain', co.website))) d(x)
                    WHERE d.x ~ '\.(eu|uk|ie|de|fr|es|it|nl|be|lu|at|ch|li|pt|se|dk|no|fi|is|pl|cz|sk|hu|ro|bg|gr|hr|si|ee|lv|lt|mt|cy)$')))
     -- removals: IN over a plain list stays fast however many there are
     AND NOT coalesce(public.lead_key('email', c.email) IN (SELECT value FROM blocked WHERE kind = 'email'), false)
     AND NOT coalesce(public.lead_key('linkedin', c.linkedin_url) IN (SELECT value FROM blocked WHERE kind = 'linkedin'), false)
     AND lower(c.company_slug) NOT IN (SELECT value FROM blocked WHERE kind = 'company')
     AND c.id::text NOT IN (SELECT value FROM blocked WHERE kind = 'contact')
     AND NOT EXISTS (SELECT 1 FROM blocked_domain b
       WHERE r.mail_domain = b.value OR right(r.mail_domain, length(b.value) + 1) = '.' || b.value OR lower(co.domain) = b.value)
$$;

-- The allowed contacts with, per filter, whether they pass it. Lists use all of them; each count leaves its own out.
-- p_company is a part of the name, or '=slug' for exactly one company.
CREATE OR REPLACE FUNCTION public.lead_filtered(p_eu_personal boolean, p_families text[], p_role text, p_role_families text[], p_company text,
                                                p_country text, p_type text, p_open boolean)
RETURNS TABLE (id bigint, company_slug text, company_name text, logo_url text, shared boolean, type text, families text[], region text, region_basis text,
               email text, name text, title text, linkedin_url text, source text, confidence smallint, seen_at date, open_jobs bigint,
               by_title boolean, ok_field boolean, ok_role boolean, ok_company boolean, ok_country boolean, ok_type boolean, ok_open boolean)
LANGUAGE sql STABLE AS $$
  WITH jobs AS (
    SELECT h.company_slug, sum(h.open_jobs) AS n FROM crawler.company_hiring h
     WHERE (p_families IS NULL OR h.role_family = ANY (p_families)) AND (p_country IS NULL OR h.country = p_country) GROUP BY 1
  )
  SELECT a.id, a.company_slug, co.name, coalesce(co.icon_url, co.logo_url), a.shared, a.type, a.families, a.region, a.region_basis,
         a.email, a.name, a.title, a.linkedin_url, a.source, a.confidence, a.seen_at, coalesce(j.n, 0),
         t.by_title,
         p_families IS NULL OR a.families && p_families,
         p_role IS NULL OR t.by_title OR coalesce(a.families && p_role_families, false),
         CASE WHEN p_company IS NULL THEN true WHEN left(p_company, 1) = '=' THEN a.company_slug = substr(p_company, 2)
           ELSE position(lower(p_company) IN lower(coalesce(co.name, a.company_slug))) > 0
             OR (t.compact <> '' AND position(t.compact IN regexp_replace(lower(coalesce(co.name, '') || ' ' || a.company_slug), '[^a-z0-9 ]', '', 'g')) > 0) END,
         p_country IS NULL OR a.region IS NOT DISTINCT FROM p_country,
         p_type IS NULL OR a.type = p_type,
         p_open IS NULL OR (coalesce(j.n, 0) > 0) = p_open
    FROM public.lead_allowed(p_eu_personal) a
    LEFT JOIN crawler.company co ON co.slug = a.company_slug
    LEFT JOIN jobs j ON j.company_slug = a.company_slug
    CROSS JOIN LATERAL (SELECT p_role IS NOT NULL AND position(lower(p_role) IN lower(coalesce(a.title, ''))) > 0 AS by_title,
                               regexp_replace(lower(coalesce(p_company, '')), '[^a-z0-9]', '', 'g') AS compact) t
$$;

-- "a•••@c•••.com": enough to see that there is an address, not enough to use it.
CREATE OR REPLACE FUNCTION public.lead_mask(p_email text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN position('@' IN p_email) > 1
    THEN left(p_email, 1) || '•••@' || left(split_part(p_email, '@', 2), 1) || '•••.' || substring(p_email FROM '[^.@]+$') END
$$;

-- One page. Shared mailboxes first; inside each group the regions take turns (US, IN, EU, US, ...), one contact per company
-- before a second one, then unknown regions.
CREATE OR REPLACE FUNCTION public.lead_list(p_user uuid, p_eu_personal boolean DEFAULT false, p_families text[] DEFAULT NULL, p_role text DEFAULT NULL,
  p_role_families text[] DEFAULT NULL, p_company text DEFAULT NULL, p_country text DEFAULT NULL, p_type text DEFAULT NULL, p_open boolean DEFAULT NULL,
  p_limit int DEFAULT 20, p_offset int DEFAULT 0)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH hit AS MATERIALIZED (
    SELECT * FROM public.lead_filtered(p_eu_personal, p_families, p_role, p_role_families, p_company, p_country, p_type, p_open)
     WHERE ok_field AND ok_role AND ok_company AND ok_country AND ok_type AND ok_open
  ), one AS (
    SELECT h.*, row_number() OVER (PARTITION BY shared, region, company_slug ORDER BY by_title DESC, confidence DESC NULLS LAST, seen_at DESC NULLS LAST, id) AS nth FROM hit h
  ), turn AS (
    SELECT o.*, row_number() OVER (PARTITION BY shared, region ORDER BY by_title DESC, nth, open_jobs > 0 DESC, confidence DESC NULLS LAST, seen_at DESC NULLS LAST, id) AS rn FROM one o
  ), page AS (
    SELECT t.*, row_number() OVER w AS pos FROM turn t
    WINDOW w AS (ORDER BY shared DESC, region IS NULL, rn, CASE region WHEN 'US' THEN 1 WHEN 'IN' THEN 2 ELSE 3 END, id)
    ORDER BY pos LIMIT greatest(least(p_limit, 50), 1) OFFSET greatest(p_offset, 0)
  ), paid AS MATERIALIZED (SELECT v.* FROM crawler.company_pay_shown v WHERE v.company_slug IN (SELECT company_slug FROM page))
  SELECT jsonb_build_object('total', (SELECT count(*) FROM hit), 'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
      'id', p.id, 'type', p.type, 'shared', p.shared,
      'name', CASE WHEN p.name !~ '[@0-9]' THEN n.first || coalesce(' ' || upper(left(n.last, 1)) || '.', '') END,
      'title', CASE WHEN p.title !~ '@|[0-9][0-9 ().-]{6,}' THEN p.title END,
      'company', jsonb_build_object('slug', p.company_slug, 'name', p.company_name, 'logo', p.logo_url),
      'fields', p.families,
      -- 'company': no one said what this contact hires for, the fields are those of the whole company
      'fields_basis', CASE WHEN cc.hires_for IS NOT NULL THEN 'contact' WHEN p.families <> '{}' THEN 'company' END, 'country', p.region, 'country_basis', p.region_basis, 'open_jobs', p.open_jobs,
      'has_email', p.email IS NOT NULL, 'email_hint', public.lead_mask(p.email), 'has_linkedin', p.linkedin_url IS NOT NULL,
      'source', p.source, 'seen_at', p.seen_at, 'matched', CASE WHEN p_role IS NOT NULL THEN CASE WHEN p.by_title THEN 'title' ELSE 'field' END END,
      'revealed', EXISTS (SELECT 1 FROM public.lead_reveals r WHERE r.user_id = p_user AND r.contact_id = p.id),
      'pay', y.pay) ORDER BY p.pos)
      FROM page p
      JOIN crawler.company_contact cc ON cc.id = p.id
      -- "Doe, Jane" and "Jane Doe" -> Jane, Doe
      LEFT JOIN LATERAL (SELECT split_part(s.v, ' ', 1) AS first, nullif(substring(s.v FROM ' ([^ ]+)$'), '') AS last
                           FROM (SELECT btrim(regexp_replace(p.name, '^([^,]+),\s*([^,]+)$', '\2 \1')) AS v) s) n ON true
      LEFT JOIN LATERAL (
        SELECT jsonb_build_object('field', c.role_family, 'country', c.country, 'currency', c.currency, 'low', c.pay_low, 'typical', c.pay_typical, 'high', c.pay_high,
                                  'kind', c.kind, 'is_range', c.is_range, 'samples', c.samples, 'label', c.label, 'as_of', c.as_of) AS pay
          FROM paid c
         WHERE c.company_slug = p.company_slug AND c.country = p.region
           AND c.role_family = ANY (coalesce(p_families, CASE WHEN NOT p.by_title THEN p_role_families END, p.families))
         ORDER BY array_position(ARRAY['advert', 'filing', 'reported'], c.kind) NULLS LAST, c.samples DESC, c.role_family LIMIT 1) y ON true
  ), '[]'::jsonb))
$$;

-- The same contacts as lead_list, one row per company, with its open jobs and pay per field. No contact details.
CREATE OR REPLACE FUNCTION public.lead_companies(p_eu_personal boolean DEFAULT false, p_families text[] DEFAULT NULL, p_role text DEFAULT NULL,
  p_role_families text[] DEFAULT NULL, p_company text DEFAULT NULL, p_country text DEFAULT NULL, p_type text DEFAULT NULL, p_open boolean DEFAULT NULL,
  p_sort text DEFAULT 'jobs', p_limit int DEFAULT 30, p_offset int DEFAULT 0)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH hit AS MATERIALIZED (
    SELECT * FROM public.lead_filtered(p_eu_personal, p_families, p_role, p_role_families, p_company, p_country, p_type, p_open)
     WHERE ok_field AND ok_role AND ok_company AND ok_country AND ok_type AND ok_open
  ), firm AS (
    SELECT h.company_slug AS slug, min(h.company_name) AS name, min(h.logo_url) AS logo, count(*) AS contacts, count(*) FILTER (WHERE h.shared) AS shared,
           max(h.open_jobs) AS open_jobs
      FROM hit h GROUP BY 1
  ), page AS (
    SELECT f.*, row_number() OVER w AS pos FROM firm f
    WINDOW w AS (ORDER BY CASE p_sort WHEN 'name' THEN 0 WHEN 'contacts' THEN f.contacts ELSE f.open_jobs END DESC,
                          CASE p_sort WHEN 'name' THEN 0 WHEN 'contacts' THEN f.open_jobs ELSE f.contacts END DESC, lower(coalesce(f.name, f.slug)), f.slug)
    ORDER BY pos LIMIT greatest(least(p_limit, 50), 1) OFFSET greatest(p_offset, 0)
  ), paid AS MATERIALIZED (
    SELECT v.company_slug, jsonb_agg(jsonb_build_object('field', v.role_family, 'country', v.country, 'currency', v.currency, 'low', v.pay_low, 'typical', v.pay_typical, 'high', v.pay_high,
             'kind', v.kind, 'is_range', v.is_range, 'samples', v.samples, 'label', v.label, 'as_of', v.as_of) ORDER BY v.role_family, v.country) AS pay
      FROM crawler.company_pay_shown v
     WHERE v.company_slug IN (SELECT slug FROM page) AND (p_families IS NULL OR v.role_family = ANY (p_families)) AND (p_country IS NULL OR v.country = p_country)
     GROUP BY 1
  )
  SELECT jsonb_build_object('total', (SELECT count(*) FROM firm), 'contacts', (SELECT count(*) FROM hit), 'rows', coalesce((
    SELECT jsonb_agg(jsonb_build_object('slug', p.slug, 'name', p.name, 'logo', p.logo, 'contacts', p.contacts, 'shared', p.shared, 'open_jobs', p.open_jobs,
      'hiring', (SELECT coalesce(jsonb_agg(jsonb_build_object('k', j.k, 'n', j.n) ORDER BY j.n DESC, j.k), '[]') FROM (
         SELECT h.role_family AS k, sum(h.open_jobs) AS n FROM crawler.company_hiring h
          WHERE h.company_slug = p.slug AND h.open_jobs > 0 AND (p_families IS NULL OR h.role_family = ANY (p_families)) AND (p_country IS NULL OR h.country = p_country)
          GROUP BY 1) j),
      'pay', coalesce((SELECT y.pay FROM paid y WHERE y.company_slug = p.slug), '[]'::jsonb)) ORDER BY p.pos)
      FROM page p), '[]'::jsonb))
$$;

-- How many contacts each choice of a filter would give, with the other filters kept.
CREATE OR REPLACE FUNCTION public.lead_facets(p_eu_personal boolean DEFAULT false, p_families text[] DEFAULT NULL, p_role text DEFAULT NULL,
  p_role_families text[] DEFAULT NULL, p_company text DEFAULT NULL, p_country text DEFAULT NULL, p_type text DEFAULT NULL, p_open boolean DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH f AS MATERIALIZED (
    SELECT * FROM public.lead_filtered(p_eu_personal, p_families, p_role, p_role_families, p_company, p_country, p_type, p_open) WHERE ok_role
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM f WHERE ok_field AND ok_company AND ok_country AND ok_type AND ok_open),
    'field', (SELECT coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC, k), '[]') FROM (
       SELECT x AS k, count(*) AS n FROM f, unnest(families) x WHERE ok_company AND ok_country AND ok_type AND ok_open GROUP BY 1) a),
    'country', (SELECT coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC, k), '[]') FROM (
       SELECT region AS k, count(*) AS n FROM f WHERE ok_field AND ok_company AND ok_type AND ok_open GROUP BY 1) a),
    'type', (SELECT coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC, k), '[]') FROM (
       SELECT type AS k, count(*) AS n FROM f WHERE ok_field AND ok_company AND ok_country AND ok_open GROUP BY 1) a),
    'open_jobs', (SELECT count(*) FROM f WHERE ok_field AND ok_company AND ok_country AND ok_type AND open_jobs > 0),
    'company', (SELECT coalesce(jsonb_agg(jsonb_build_object('k', k, 'name', name, 'n', n) ORDER BY n DESC, k), '[]') FROM (
       SELECT company_slug AS k, min(company_name) AS name, count(*) AS n FROM f WHERE ok_field AND ok_company AND ok_country AND ok_type AND ok_open
        GROUP BY 1 ORDER BY 3 DESC, 1 LIMIT 20) a))
$$;

CREATE OR REPLACE FUNCTION public.lead_reveals_today(p_user uuid)
RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT count(*)::int FROM public.lead_reveals WHERE user_id = p_user AND revealed_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
$$;

-- One contact's address. The per-user lock makes the count and the insert one step, so parallel calls cannot pass the limit.
-- Opening the same contact again is free. A held back, removed or unknown id gives the same answer and costs nothing.
CREATE OR REPLACE FUNCTION public.lead_reveal(p_user uuid, p_contact bigint, p_limit int, p_eu_personal boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  c record; used int; is_new boolean;
  since timestamptz;
BEGIN
  IF p_user IS NULL OR p_limit IS NULL THEN RAISE EXCEPTION 'lead_reveal: user and limit are required'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('lead_reveal:' || p_user::text, 0));
  SELECT a.id, a.email, a.name, a.title, a.linkedin_url, a.source, a.source_url, a.seen_at INTO c FROM public.lead_allowed(coalesce(p_eu_personal, false)) a WHERE a.id = p_contact;
  since := date_trunc('day', clock_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  SELECT count(*) INTO used FROM public.lead_reveals r WHERE r.user_id = p_user AND r.revealed_at >= since;
  IF c.id IS NULL THEN RETURN jsonb_build_object('status', 'not_found', 'used', used); END IF;
  is_new := NOT EXISTS (SELECT 1 FROM public.lead_reveals r WHERE r.user_id = p_user AND r.contact_id = p_contact);
  IF is_new THEN
    IF used >= p_limit THEN RETURN jsonb_build_object('status', 'limit', 'used', used); END IF;
    INSERT INTO public.lead_reveals (user_id, contact_id, revealed_at) VALUES (p_user, p_contact, clock_timestamp());
    used := used + 1;
  END IF;
  RETURN jsonb_build_object('status', 'ok', 'used', used, 'contact', jsonb_build_object('id', c.id, 'email', c.email, 'name', c.name,
    'title', CASE WHEN c.title !~ '[0-9][0-9 ().-]{6,}' THEN c.title END, 'linkedin_url', c.linkedin_url, 'source', c.source, 'source_url', c.source_url, 'seen_at', c.seen_at));
END $$;

DO $$
DECLARE f regprocedure; t text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['lead_suppressions', 'lead_reveals'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', t);
    FOR r IN SELECT rolname FROM pg_roles WHERE rolname LIKE 'aa\_worker%' LOOP EXECUTE format('REVOKE ALL ON public.%I FROM %I', t, r); END LOOP;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO service_role', t);
  END LOOP;
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.proname IN ('lead_key', 'lead_suppress', 'lead_allowed', 'lead_filtered', 'lead_mask', 'lead_list', 'lead_companies', 'lead_facets', 'lead_reveals_today', 'lead_reveal') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f);
    FOR r IN SELECT rolname FROM pg_roles WHERE rolname LIKE 'aa\_worker%' LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM %I', f, r); END LOOP;
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
  END LOOP;
END $$;

-- Applied 2027-01-01. Without this the planner guesses a handful of companies and loops over all 10,000 for each contact (4 s instead of 0.5 s).
DO $$
DECLARE f regprocedure;
BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.proname IN ('lead_list', 'lead_companies', 'lead_facets') LOOP
    EXECUTE format('ALTER FUNCTION %s SET enable_nestloop = off', f);
  END LOOP;
END $$;
