# Vloombox SEO Status

**Last updated:** 2027-01-02  
**Site:** https://www.vloombox.in  
**Repo:** bazookaBaron/Pandora  
**Rule:** This branch (`seo/tracker`) is tracking-only. Never merge into `main`.

## Phase
- **Completed:** Phase 1 foundation (name removal, AI bots in robots.txt, llms.txt, CollectionPage + FAQPage schema, H1/copy cleanups).
- **Current:** Daily automation. Explicit AI-bot allows confirmed live. Focus on JobPosting accuracy, sitemap lastmod, content clusters.

## Live health (2026-11-12)
| Check | Status |
|--------|--------|
| robots.txt | Live with explicit allows for OAI-SearchBot, Claude-SearchBot, PerplexityBot, GPTBot, Google-Extended, etc. Private paths disallowed. Sitemap linked. |
| /llms.txt | Present, accurate entity definition + primary pages. |
| Personal name on legal/about | Not detected (about page clean). |
| Schema | CollectionPage / FAQPage present per prior; homepage title still hardcodes ~14k. |
| Sitemap | Large (core + company + DSA pages), no lastmod observed. |
| Brand pollution | Confirmed: weekday.works, foundit list jobs "at Vloombox" (employer misattribution). |

## Active priorities
1. Merge PR #12 (pageviews), then read 7d of real traffic. JobPosting: no public job-detail pages exist; revisit only if per-job pages are added.
2. Sitemap lastmod discipline + IndexNow consideration.
3. Internal link graph + topic cluster outlines (DSA, system design, resume, referrals, trends).
4. GEO Q&A blocks + entity clarity.
5. Title/H1 alignment (dynamic job count).

## Latest run (2027-01-02)
- GSC export through 12-30: 12-25 20, 12-26 4, 12-27 9, 12-28 9, 12-29 11, 12-30 15 imp, 1 click (12-30). Last 7d by page: /jobs/company/hcltech 51 imp pos 13.5, 1 clk; homepage 5 imp pos 2.2; /autoapply 3 pos 1.3; rest 1-2 imp. Nothing actionable at this volume. PostHog not loaded. Inbox empty (3d). Open PRs #14, #9 not mine. No PR, blog or outreach.

## Previous run (2027-01-01)
- GSC export still ends 12-29 (no new days): imp 12-20..29 = 5/8/13/10/2/20/4/9/9/11, 0 clicks. Nothing actionable. Inbox empty (3d). Open PRs #14, #9 not mine. PostHog not loaded. No PR, blog or outreach.

## Previous run (2026-12-31)
- GSC export through 12-29: imp 12-23..29 = 10/2/20/4/9/9/11, 0 clicks. /jobs/company/hcltech 36 imp pos 15.1; homepage 5 imp pos 2.2; /autoapply 3 imp pos 1.3. Nothing actionable. PostHog not loaded. Inbox empty. No PR, blog or outreach.

## Previous run (2026-12-30)
- GSC export through 12-27: imp 12-21..27 = 8/13/10/2/20/4/9, 0 clicks. /jobs/company/hcltech 45 imp pos 16.7; homepage 5 imp pos 2.2; /autoapply 3 imp pos 1.3. Nothing actionable. PostHog not loaded. Inbox empty. Open PRs #14, #9 not mine. No PR, blog or outreach.

## Previous run (2026-12-29)
- GSC export still ends 12-26 (no new days since last run): imp 12-20..26 = 5/8/13/10/2/7/4, 0 clicks. Last 7d by page: /jobs/company/hcltech 40 imp pos 18.1, 0 clk; homepage 6 imp pos 3.3; /autoapply 3 imp pos 1.3; rest 1-2 imp. Nothing actionable at this volume. PostHog not checked (connector not loaded). Inbox empty (3d). Open PRs #14, #9 not mine. No PR, blog or outreach.

## Previous run (2026-12-28)
- GSC export through 12-26: imp 12-20..26 = 5/8/13/10/2/7/4, 0 clicks. /jobs/company/hcltech 50 imp pos 19.0 (7d), homepage 6 imp pos 3.3. Nothing actionable. PostHog not loaded. Inbox empty. Open PRs #21, #14, #9 not mine. No PR, blog or outreach.

## Previous run (2026-12-26)
- GSC export through 12-24: imp 12-19..24 = 11/5/8/13/10/2, 0 clicks (last click 12-11). Only /jobs/company/hcltech has volume (company-name queries, pos 2-29); homepage 2 imp pos 15.5. Nothing actionable. PostHog not loaded. Inbox empty. No PR, blog or outreach.

## Previous run (2026-12-24)
- GSC export through 12-22: imp 12-17..22 = 4/4/11/5/8/13, clicks 0 each day. Last 7d by page: /jobs/company/hcltech dominates (company-name queries like "hcl jobs", pos 2-29 mixed, 0 clk); homepage 2 imp pos 15.5; nvidia 1. Nothing actionable at this volume. PostHog connector not loaded. Inbox empty (3d). No PR, blog or outreach (personal mailbox blocker unchanged).

## Previous run (2026-12-23)
- GSC export through 12-20: imp 12-14..20 = 10/8/5/4/4/11/5, clicks 0 each day. Last 7d by page: /jobs/company/hcltech 34 imp pos 21.0, 0 clk; /jobs/company/nvidia 2 imp; homepage 2 imp pos 15.5 (down from pos ~1 in early Dec spike; tiny volume, watch). Query text hidden. PostHog not loaded. Inbox empty (3d). Open PRs #14, #9 not mine. No PR, blog or outreach (personal mailbox blocker unchanged).

## Previous run (2026-12-22)
- GSC export through 12-19: imp 12-12..19 = 6/8/10/8/5/4/4/11, clicks 0 each day. Last 6d by page: /jobs/company/hcltech 30 imp pos 20.9, 0 clk; /jobs/company/nvidia 2 imp; all else 1 imp. Query text hidden. Nothing actionable at this volume. PostHog not checked (connector not loaded). Inbox empty (3d). No PR, blog or outreach (personal mailbox blocker unchanged).

## Previous run (2026-12-20)
- GSC export through 12-17: imp 8/10/8/5/4 for 12-13..17, 0 clk. Only /jobs/company/hcltech has volume (7 imp, pos ~24, 0 clk); company-name queries only. Inbox empty. PostHog not loaded. Nothing actionable. No PR, blog or outreach.

## Previous run (2026-12-19)
- GSC export still ends 12-16 (imp 6/8/10/8/5, 0 clk). Only /jobs/company/hcltech has volume (22 imp, pos 18.2, 0 clk). Inbox empty. Nothing actionable. No PR, blog or outreach.

## Previous run (2026-12-18)
- GSC export through 12-16: 12-12..16 imp 6/8/10/8/5, clicks 0 each day. Only /jobs/company/hcltech has volume (27 imp, pos 21.7, 0 clk); all else 1 imp. Query text hidden. Nothing actionable. PostHog connector not loaded. Inbox: automated YouTube notice only. No PR, blog or outreach.

## Previous run (2026-12-17)
- GSC export through 12-14: 12-12..14 imp 6/8/10, clicks 0/0/0. Last 5d by page: /jobs/company/hcltech 25 imp pos 25, 0 clk; homepage 3 imp/2 clk pos 2.7; others 1-2 imp. Query text mostly hidden; visible ones are hcl company-name queries. Nothing actionable at this volume. PostHog connector not loaded. Inbox: only an automated YouTube notice (personal mailbox, no outreach). No PR, blog or outreach.

## Previous run (2026-12-16)
- GSC export through 12-13: 8/6/8 imp, 1/0/0 clk for 12-11..13; baseline, query text hidden. Nothing actionable. Inbox: automated Google notices only. No PR, blog or outreach.

## Previous run (2026-12-15)
- GSC export through 12-12: 12-09..12 imp 11/12/10/6, clicks 2/1/1/0; baseline after spike. Query text hidden. Nothing actionable. PostHog connector not loaded. Inbox quiet. No PR, blog or outreach.

## Previous run (2026-12-14)
- GSC export through 12-11: 12-09 7 imp/2 clk, 12-10 4/1, 12-11 8/1 (spike fully faded to baseline). Last 5d by page: homepage 21 imp/13 clk pos 1.1; /prepare 15 imp pos 2.9; /about 11 pos 3.0; /optimizer 7 pos 4.6; /interview 7 pos 6.3; /faq 5 pos 7.8; /jobs/company/hcltech 19 imp pos 40, 0 clk. Query text hidden. Nothing actionable at this volume. PostHog connector not loaded. Inbox: only automated Google notices (personal mailbox). No PR, blog or outreach.

## Previous run (2026-12-13)
- GSC export through 12-10: 12-08 32 imp/1 clk, 12-09 11/2, 12-10 12/1 (12-06/07 spike faded to baseline). Homepage pos 1.0; /prepare 3.4, /about 3.2, /optimizer 5.0, /faq 7.7, /interview 8.7; hcltech company page pos ~40, 0 clk. Query text hidden. Nothing actionable at this volume. PostHog connector not loaded. Inbox empty. No PR, blog or outreach.

## Previous run (2026-12-12)
- GSC export through 12-09: 12-06 17 imp/4 clk, 12-07 18/8, 12-08 16/1, 12-09 7/2 (spike fading). Last 4d: homepage 32 imp/15 clk pos 1.1; /prepare 25 imp pos 3.0; /about 17 pos 3.1; /optimizer 12 pos 5.1; /contact, /interview, /faq, /terms 8-11 imp each at pos 6-8; /jobs/company/hcltech 21 imp pos 33, 0 clk. Query text hidden. Volume too low to act on. PostHog and BigQuery-only run (PostHog connector not loaded). Inbox empty (3d). No PR, blog or outreach.

## Previous run (2026-12-11)
- GSC export through 12-08: 12-06 62 imp/4 clk, 12-07 48/8, 12-08 32/1 (pos drifting 5.7 -> 18.8). Homepage pos ~1.0-1.4 (12 clk in 4d), /prepare ~3, /about ~3, /optimizer ~5. Query text hidden, brand-type. Spike is small-volume; watch if it holds. PostHog tools unavailable this run. Inbox empty. No PR, blog or outreach.

## Previous run (2026-12-10)
- GSC export through 12-07: 280 imp / 17 clk total. Step change 12-06/07 (110 imp / 12 clk in 2 days): homepage pos 1.1 (12 clk), /prepare pos 2.9, /about 3.2, /optimizer 5.0. Query text hidden, likely brand queries; brand visibility appears to be improving (verify). PostHog connector needs re-sign-in. Inbox empty. No PR, blog or outreach.

## Previous run (2026-12-09)
- GSC export through 12-06: last 7d 51 imp / 5 clk vs prior 7d 37 / 3. Only hcltech company-name queries; nothing actionable. PostHog query failed (invalid token on connector); still no known pageviews. Inbox empty. No PR, blog or outreach.

## Previous run (2026-12-08)
- GSC export through 12-05: 170 imp / 5 clk total; last 7d ~39 imp / 1 clk. /jobs/company/hcltech = 89 imp at pos ~21, 0 clicks; nothing else with volume. PostHog: zero events in 14d (27 days post PR #12; owner must verify VITE_POSTHOG_KEY). Brand SERP: vloombox.in not visible. Inbox empty. No PR, blog or outreach.

## Previous run (2026-12-07)
- GSC export through 12-04: 167 imp / 5 clk total; last 7d only HCLTech careers-style company-name queries at pos 8-53 (1-3 imp each); nothing actionable. PostHog: zero events in last 7d (25 days post PR #12; VITE_POSTHOG_KEY / init still unverified, needs owner). Inbox empty (3d). Open PRs #14, #9 not mine. No PR, blog or outreach.

## Previous run (2026-12-06)
- GSC export through 12-03: 155 imp / 5 clk total; last 7d 45 imp / 2 clk. Company-name queries only; nothing actionable. PostHog $pageview still absent (24 days post PR #12). Inbox quiet (automated payment-failure notice only). No PR, blog or outreach.

## Previous run (2026-12-05)
- GSC export through 12-02: 157 imp / 5 clk total; last 7d 42 imp / 2 clk. Company-name queries only; nothing actionable. PostHog $pageview still absent (23 days post PR #12). Inbox quiet (automated payment-failure notice only). No PR, blog or outreach.

## Previous run (2026-12-04)
- GSC export through 12-01: 151 imp / 5 clk total; last 8d 36 imp / 2 clk. Company-name queries only; nothing actionable. PostHog $pageview still absent (22 days post PR #12). Inbox empty. No PR, blog or outreach.

## Previous run (2026-12-02)
- GSC export through 11-29: last 7d 44 imp / 3 clk vs prior 7d 92 / 1. Company-name queries only; nothing actionable. PostHog $pageview still absent (20 days post PR #12). Inbox quiet (automated payment-failure notice only). No PR, blog or outreach.

## Previous run (2026-12-01)
- GSC export through 11-28: 131 imp / 3 clk total; last 7d 48 imp / 2 clk. Company-name queries only; nothing actionable. PostHog $pageview still absent (19 days post PR #12). Brand SERP: vloombox.in not visible. Inbox quiet (only an automated payment-failure notice). No PR, blog or outreach.

## Previous run (2026-11-30)
- GSC export through 11-27: last 7d 34 imp / 2 clk vs prior 7d 59 / 1 (partial). Company-name queries only; nothing actionable. PostHog $pageview still absent (18 days post PR #12). Inbox quiet. No PR, blog or outreach.

## Previous run (2026-11-29)
- GSC export 11-12..11-26: 117 impressions / 3 clicks; last 7d 54 imp / 3 clk vs prior 7d 62 / 0. Company-name queries only; nothing actionable. PostHog $pageview still absent (17 days post PR #12). Inbox quiet. No PR, blog or outreach. Open PRs #14, #9 not mine.

## Previous run (2026-11-28)
- GSC export 11-12..11-25: 115 impressions / 3 clicks; last 7d 56 imp / 3 clk vs prior 7d 59 / 0. Company-name queries only; nothing actionable. PostHog $pageview still absent (16 days post PR #12). Brand SERP: vloombox.in not visible for "vloombox". Inbox quiet. No PR, blog or outreach. Open PRs #14, #9 not mine.

## Previous run (2026-11-24)
- GSC export 11-12..11-21: 10 days, 83 impressions / 1 click, company-name queries only; nothing actionable. PostHog $pageview still absent. Inbox quiet. No PR, blog or outreach (personal mailbox blocker). Open PRs #14, #9 not mine.

## Previous run (2026-11-23)
- GSC export 11-12..11-20: 9 days, 80 impressions / 1 click (dsa/company page, mobile India). Still company-name queries; nothing actionable. PostHog $pageview still absent (14d). Inbox quiet. No PR, blog or outreach. Open PRs #14, #9 not mine.

## Previous run (2026-11-22)
- GSC export 11-12..11-19: 8 days, 63 impressions / 0 clicks, company-name queries only. PostHog $pageview still absent (14d). Inbox quiet. No PR, blog or outreach. Open PRs #14, #9 not mine.

## Previous run (2026-11-21)
- GSC export 11-12..11-18: 7 days, ~59 impressions / 0 clicks, company-name queries only. PostHog $pageview still absent. Inbox quiet. No PR, blog or outreach. Open PRs #14, #9 not mine.

## Previous run (2026-11-20)
- GSC export 11-12..11-17: 6 days, ~56 impressions / 0 clicks, company-name queries only; nothing actionable. PostHog $pageview still absent. Inbox quiet. No PR, blog or outreach. Open PRs #14, #9 not mine.

## Previous run (2026-11-19)
- GSC export 11-12..11-16: 5 days, 44 impressions / 0 clicks total; still company-name queries (hcltech jobs page most impressions, avg pos 6-35; dsa/company pages pos 3-30). No query x page pair with enough volume to act on. PostHog $pageview still absent (6+ days post PR #12 merged; confirm VITE_POSTHOG_KEY on Railway). Live fetch tool unavailable this run. No PR, blog or outreach (personal mailbox blocker unchanged). Open PRs #14, #9 not mine.

## Previous run (2026-11-18)
- GSC export 11-12..11-15: 33 impressions / 0 clicks, company-name queries only. PostHog $pageview still absent (12 days post PR #12). No PR, blog or outreach. Open PRs #14, #9 not mine.

## Previous run (2026-11-17)
- GSC export: 24 impressions / 0 clicks over 11-12..11-14 (company-name queries only). PostHog $pageview still absent (6 days post PR #12; check VITE_POSTHOG_KEY). No PR, blog or outreach. Open PRs #14, #9 not mine.

## Previous run (2026-11-16)
- GSC export first data (11-12..13): about 13 impressions, 0 clicks, on /jobs/company/hcltech, /jobs/company/nvidia, /dsa/company/trilogy for company-name queries. Too thin to act on. PostHog $pageview still absent 3 days after PR #12 (check VITE_POSTHOG_KEY on Railway). No PR, blog or outreach (personal mailbox blocker unchanged).

## Previous run (2026-11-15)
- GSC export tables now exist but have 0 rows; PostHog still no $pageview; no PR, blog or outreach this run (no data to drive them). Jobs snapshot 13,986 on 11-14 (closed_postings always 0; do not publish counts).

## Previous run (2026-11-14)
- PR #13 merged (squash, CI green): homepage title no longer hardcodes a job count. GSC export dataset still has zero tables (empty list). PostHog `$pageview` still not seen in 30d. Jobs snapshot is volatile: 5,117 (11-09) -> 13,988 (11-10) -> 13,930 (11-11) -> 3,838 (11-12) -> 13,534 (11-13); crawl/ingestion instability, so no stats in public content. Brand SERP check: vloombox.in not in top 10 for its own name. No blog, 0 outreach (personal mailbox; no replies/support mail).

## Previous run (2026-11-13 run 2)
- PR #13 open, CI green, merge blocked by permissions (homepage title no longer hardcodes 14,000+). GSC export tables not present yet; PostHog has no $pageview yet. Jobs snapshot dropped 13,930 -> 3,838 on 11-12 (investigate). Blog and outreach skipped (see history).

## Last actions (2026-11-13)
- Found PostHog `$pageview` = 0 for 30d (capture_pageview:false, helper unused). Opened PR #12 to fix. Awaiting review/merge; also confirm VITE_POSTHOG_KEY is set in Railway.
- Reclassified JobPosting item: no public job-detail route exists.
- No SERP visibility change; no personal-name leak.

## Previous actions (2026-11-12)
- Live state check: robots/llms/sitemap/about healthy.
- SERP spot-checks: no strong organic for priority non-brand terms; brand pollution persists.
- PostHog: prior quiet signal; no new traffic data this run.
- Tracker refresh only (monitoring day).

## Next actions
- Sketch safe JobPosting JSON-LD addition (hiringOrganization from real company data).
- Add lastmod to sitemap generation if low-risk.
- Content cluster outlines in backlog.

## Blockers
- Gmail connector is a personal mailbox: outreach paused until a Vloombox mailbox is connected.
- No GSC private key (rely on live fetches + public SERP + PostHog).
- PostHog traffic baseline unavailable until PR #12 ships (and VITE_POSTHOG_KEY is confirmed set).
- Brand pollution requires accurate schema + possible content disambiguation; third-party control limited.
