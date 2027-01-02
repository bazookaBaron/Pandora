# The site's pages (`frontend/src/newui`)

Look and behaviour: the approved demo in `C:/Users/debna/source/repos/Pandora/design/v3` (read only). Rules for looks and words: its `BRIEF.md`.
This is the only look; there is no switch.

## Files

`frontend/src/newui/`

| File | What |
|---|---|
| `shell.css` | tokens, resets, bars, pop-ups, small shared controls. All under `.nui` |
| `Shell.jsx` | top bar, phone bottom bar, settings menu, cart. Mounted once in `App.jsx` |
| `routes.jsx` | one line per address; wins over a route with the same path in `App.jsx` |
| `nav.js` | bar entries, `groupOf(field)`, `OFFICE_FIELDS` |
| `kit.jsx`, `Foot.jsx` | everything a page needs (below); the footer |
| `icons.jsx` | `Icon`, `Mark` (logo) |
| `welcome.js`, `onboarding.js` | who is sent to the first questions; `useWelcome()` for that page |
| `cart.js` | `openCart()` from any page |
| `pages/<Page>.jsx`, `pages/<Page>.css` | one page. **Only its owner edits it.** More files for a page go in `pages/<page>/` |

## One site for everyone

- The bars are the same for every user: Jobs, Market, Contacts, Auto Apply, Profile. Tech is only a profession in the filters. There is no tech view and no practice, interview or referral page.
- `/` is the landing page for guests. Signed in: `/welcome` once (until finished or skipped), then the page they wanted before signing in, else `/jobs`.
- `/apply/*` (the separate app) goes to the matching page (`movedTo` in `nav.js`). `experience` from `/api/onboarding` is not used.
- The resume page (`/optimizer`) is reached from Profile and Jobs.

## Which page is which

| Page file | Address | Demo | Class prefix | Data |
|---|---|---|---|---|
| `Jobs` | `/jobs` | `jobs.js` | `jb-` | `lib/useJobs.js`, `lib/useCart.js` (answers: comments in `routes/jobs.js`, `routes/cart.js`) |
| `Market` | `/market`, `/market/:role` | `market.js` | `nm-` | `lib/useMarket.js`; `GET /api/market/overview?country=US\|IN\|EU&scope=all\|tech&field=`, `/suggest?q=`, `/role/:slug` |
| `Contacts` | `/contacts` | `contacts.js` | `ct-` | `/api/leads` (sign-in): `?field,role,company,country,type,open,page`, `/facets`, `POST /:id/reveal` (10 a day). Write `lib/useLeads.js` |
| `AutoApply` | `/autoapply` | `auto.js` | `au-` | `lib/useAutoApply.js`, `lib/useCart.js` |
| `BuyBatch` | `/autoapply/buy`, `?step=size` | none | `au-` | `lib/allRoles.js` (titles), `autoapply/TopUp.jsx` for money |
| `Batch`, `BatchAnswers` | `/autoapply/batches/:id`, `.../answers` | none | `au-` | `lib/useAutoApply.js`, `lib/useBatchAnswers.js` |
| `NeedsYou`, `SavedAnswers` | `/autoapply/needs-you`, `/autoapply/answers` | none | `au-` | `lib/useAutoApply.js`; checks in `autoapply/check.js` |
| `Inbox` | `/autoapply/inbox` | none | `au-` | `lib/useAutoApply.js` |
| `Results` | `/autoapply/account` (`#sites`, `#stats`) | none | `au-` | replies and site logins; any other part goes to Profile (`autoapply/setupLinks.js`) |
| `Health` | `/autoapply/admin/health` | none | `au-` | admins only |
| `Profile` | `/profile` | `profile.js` | `pf-` | `lib/useAutoApply.js`, `ThemeSwitch` from `Shell.jsx` |
| `Login` | `/auth` | `login.js` | `lg-` | `contexts/AuthContext`. No bars here |
| `Onboarding` | `/welcome`, `/welcome/:step` | `BRIEF.md` (no demo page) | `ob-` | `useWelcome()` from `newui/onboarding.js` (state, leave, skip), `useSaveStep`, `useCompleteOnboarding`, `useRoleCatalog`, `useMatches` from `lib/allRoles.js`; answers: comment in `routes/onboarding.js`. No bars here |
| `Resume` | `/optimizer` | `login.js` (`resume`) | `rs-` | `/api/generate` |
| `Landing` | `/` for guests | none | `hm-` | `/api/jobs/search`, `lib/useMarket.js` |
| `Pricing` | `/pricing` | none | `pr-` | `lib/brand.js`, `/api/subscriptions` |
| `Subscribed` | `/subscription/success` | none | `pd-` | `/api/subscriptions/status` |
| `Blog` | `/blog`, `/blog/:slug` | none | `bl-`, `bp-` | `/api/blog`; removed topics are hidden by `lib/blogTopics.js` |
| `Faq`, `About`, `Contact` | `/faq`, `/about`, `/contact` | none | `fq-`, `ab-`, `cn-` | `lib/faq.js` (also the structured data) |
| `Legal` | `/terms`, `/privacy`, `/refunds`, `/legal/*` | none | `lw-` | text in the file: change it only on purpose |

`src/pages/apply` and `src/pages/autoapply` hold only logic without a screen (costs, setup questions, inbox items) that these pages import.

## After a deploy

A tab left open asks `/api/version` at most every ten minutes and loads the new build on the next page change (`lib/newDeploy.js`). Not in a form, a payment, an open pop-up or after typing. A new page with a form: add its address to `FORMS` in `lib/newDeployRules.js`.

## Writing a page

```jsx
import { Page, Icon, Sheet, State, Sk, toast } from '../kit'
import './Contacts.css'

export default function Contacts() {
    return <Page name="contacts" title="Hiring contacts">...</Page>
}
```

- `<Page name title foot>`: root of the page. Sticky things use `top: var(--nui-top)` and `bottom: var(--bnav-h)`.
- `<Layer label className onClose>`: bare pop-up with cover, Esc, focus kept and returned; you give it its shape. `<Sheet title footer onClose>`: ready-made, from below on phones. `<Popover anchor={ref} label onClose>`: under a button. Render them only while open; `data-close` inside closes.
- `toast('Removed', { action: { label: 'Undo', onClick } })`. Failed mutations already show a toast; `meta: { silent: true }` stops that.
- `<Seg label value onChange options>`, `<State title>` and `<State error onRetry>`, `<Sk w h>`, `<CoLogo company slug size>`, `.nui-btn` (`is-line`, `is-text`), `.num`, `.vh`.
- `useStored(key, fallback)`: small state in this browser. `errorText(err)`: a sentence for a person.
- Guest needs to sign in: `navigate(authPathFor(location))` from `lib/returnTo.js`.
- Calls: `apiFetch('/api/...')` inside react-query. `err.status`, `err.code` (the API's `error.code`), `err.body`.

Every route answers 404 `not_enabled` while its switch is off: show `State`, not an error.

## Rules

- Every selector starts with `.p-<name>` or your prefix (`test/newui.test.mjs` checks). Colours only through tokens. `--icon` is for fills with `--on-icon` on them, `--brand` for text and thin lines. `.nui` needs no dark rules: tokens switch by themselves.
- Phone first; bars change at 860px. No sideways scroll at 360, 768, 1360. Nothing under 12px. One filled button per view.
- No intro text, no marketing, short sentences. Never ask for a code from an e-mail.
- Need something in `shell.css`, `kit.jsx`, `nav.js`, `routes.jsx` or `icons.jsx`? Adding a line (route, icon) is fine; do not change what others use. Commit only your own files (`git add <files>`, never `-A`).

## Run it with sample data

```
cd frontend
npm run dev:newui                       # http://localhost:5199, API on 5200. Another pair: -- --port 5299
python scripts/newui/shot.py <out> jobs contacts --in          # 360, 768, 1360, light and dark; prints errors and sideways scroll
python scripts/newui/shot.py <out> jobs --dev "slow=2000"      # other states: see the top of scripts/newui/dev.mjs
```

No keys, no database, nothing leaves the computer: real routers over made-up rows. Sign in with any e-mail and password. Something missing? Add it to `scripts/newui/dev.mjs`.
`node_modules/better-sqlite3` must be there (an optional package that `npm ci` can skip without a word).
Before you finish: `npm run build` with `VITE_MARKET=1 VITE_AUTOAPPLY=1`, `npm test`.

## Switches of the parts

On the web service: `JOBS_SEARCH_ENABLED`, `APPLY_CART_ENABLED`, `ALL_ROLES_ENABLED` with `ALL_ROLES_EMAILS` empty (the first questions; without it `/welcome` is skipped), `LEADS_ENABLED`, `MARKET_ENABLED` with `VITE_MARKET`, `VITE_AUTOAPPLY`.
