-- 81_market_company_search.sql : companies by name for GET /api/market/suggest (NOT applied automatically; apply by hand, idempotent).
-- Until it is applied, the search answers with roles and fields only.
CREATE OR REPLACE FUNCTION public.market_company_search(p_q text, p_country text, p_limit int DEFAULT 6)
RETURNS TABLE (slug text, name text, open bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH q AS (SELECT lower(btrim(p_q)) AS t, regexp_replace(lower(p_q), '[^a-z0-9]', '', 'g') AS k),
  hit AS (
    SELECT c.slug, c.name, CASE WHEN position(q.t IN lower(c.name)) = 1 OR (q.k <> '' AND position(q.k IN s.k) = 1) THEN 0 ELSE 1 END AS rank
      FROM crawler.company c, q, LATERAL (SELECT regexp_replace(c.slug, '[^a-z0-9]', '', 'g') AS k) s
     WHERE q.t <> '' AND (position(q.t IN lower(c.name)) > 0 OR (q.k <> '' AND position(q.k IN s.k) > 0))
  )
  SELECT h.slug, h.name, sum(j.open_jobs) FROM hit h JOIN crawler.company_hiring j ON j.company_slug = h.slug AND j.country = p_country AND j.open_jobs > 0
   GROUP BY h.slug, h.name, h.rank ORDER BY h.rank, 3 DESC, h.name LIMIT greatest(least(p_limit, 20), 1)
$$;

DO $$
DECLARE r text;
BEGIN
  REVOKE ALL ON FUNCTION public.market_company_search(text, text, int) FROM PUBLIC, anon, authenticated;
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname LIKE 'aa\_worker%' LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.market_company_search(text, text, int) FROM %I', r);
  END LOOP;
  GRANT EXECUTE ON FUNCTION public.market_company_search(text, text, int) TO service_role;
END $$;
