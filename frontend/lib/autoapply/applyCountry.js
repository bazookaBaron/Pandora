/**
 * Apply country: the one market (US / IN / EU) a user is auto-applied in. A US user is only ever matched with US
 * jobs, an India user with IN jobs, a Europe user with EU jobs (any European country code, or the crawler's 'EU'
 * bucket, counts as EU).
 *
 * The user's apply country (applyCountryOf):
 *   prefs.apply_country (Setup's Role step)  ->  answer fields.country (a country name)  ->  profiles.country (IP)  ->  'IN'
 *
 * Pure (no Node or browser APIs): the API and the Setup page import it. Mirrors cloud_hunter/saas/geo.py
 * (AutoJobApplier); keep the two in step.
 */

export const APPLY_COUNTRIES = ["US", "IN", "EU"];
export const DEFAULT_COUNTRY = "IN";
export const APPLY_COUNTRY_LABELS = { IN: "India", US: "United States", EU: "Europe" };

// Europe bucket: EU-27 + EEA / UK / Switzerland
export const EUROPE_CODES = ["AT", "BE", "BG", "HR", "CY", "CZ", "DK", "EE", "FI", "FR", "DE", "GR", "HU", "IE", "IT", "LV", "LT",
  "LU", "MT", "NL", "PL", "PT", "RO", "SK", "SI", "ES", "SE", "GB", "UK", "CH", "NO", "IS", "LI"];

const NAMES = {
  india: "IN", bharat: "IN",
  "united states": "US", "united states of america": "US", usa: "US", us: "US", "u.s.": "US", "u.s.a.": "US", america: "US",
  europe: "EU", "european union": "EU", eu: "EU",
  austria: "AT", belgium: "BE", bulgaria: "BG", croatia: "HR", cyprus: "CY", "czech republic": "CZ", czechia: "CZ",
  denmark: "DK", estonia: "EE", finland: "FI", france: "FR", germany: "DE", greece: "GR", hungary: "HU", ireland: "IE",
  italy: "IT", latvia: "LV", lithuania: "LT", luxembourg: "LU", malta: "MT", netherlands: "NL", "the netherlands": "NL",
  poland: "PL", portugal: "PT", romania: "RO", slovakia: "SK", slovenia: "SI", spain: "ES", sweden: "SE",
  "united kingdom": "GB", uk: "GB", "great britain": "GB", england: "GB", scotland: "GB",
  switzerland: "CH", norway: "NO", iceland: "IS", liechtenstein: "LI",
};
const CODE_TO_NAME = { GB: "United Kingdom", UK: "United Kingdom", CZ: "Czech Republic", NL: "Netherlands", US: "United States", IN: "India" };
for (const [n, c] of Object.entries(NAMES)) {
  if (!CODE_TO_NAME[c] && c !== "EU" && n.length > 3) CODE_TO_NAME[c] = n.replace(/\b[a-z]/g, (x) => x.toUpperCase());
}

const key = (v) => String(v ?? "").trim().toLowerCase().replace(/\s+/g, " ");

/** ISO-2 code for a country name or code ('Germany' -> 'DE', 'us' -> 'US'); null when unknown. */
export function countryCode(v) {
  const s = key(v);
  if (!s) return null;
  return NAMES[s] || (/^[a-z]{2}$/.test(s) ? s.toUpperCase() : null);
}

/** 'US' / 'IN' / 'EU' for a country code or name; null otherwise (other countries are not served). */
export function market(v) {
  const c = countryCode(v);
  if (!c) return null;
  if (c === "US" || c === "IN" || c === "EU") return c;
  return EUROPE_CODES.includes(c) ? "EU" : null;
}

/** The user's apply country (see the file comment). Always one of APPLY_COUNTRIES. */
export function applyCountryOf(prefs, answers, profileCountry) {
  for (const v of [prefs && prefs.apply_country, answers && answers["fields.country"], profileCountry]) {
    const m = market(v);
    if (m) return m;
  }
  return DEFAULT_COUNTRY;
}

/** aa_jobs.country values of an apply country ('EU' -> 'EU' + every European code). */
export function jobCodes(applyCountry) {
  const m = market(applyCountry) || DEFAULT_COUNTRY;
  return m === "EU" ? ["EU", ...EUROPE_CODES.filter((c) => c !== "UK")] : [m];
}

/** The Setup 'Country' answer to pre-fill: the profile's own country name when it is in the apply market, else the
 *  market's country (US -> United States, IN -> India); '' for Europe without a European profile country. */
export function countryNameFor(applyCountry, profileCountry) {
  const m = market(applyCountry) || DEFAULT_COUNTRY;
  const pc = countryCode(profileCountry);
  if (pc && market(pc) === m && CODE_TO_NAME[pc]) return CODE_TO_NAME[pc];
  return m === "EU" ? "" : CODE_TO_NAME[m];
}

/** The Setup 'Countries you can work in' default: the user's own country code ('' when unknown in Europe). */
export function workAuthDefault(applyCountry, profileCountry) {
  const m = market(applyCountry) || DEFAULT_COUNTRY;
  if (m !== "EU") return m;
  const pc = countryCode(profileCountry);
  return pc && market(pc) === "EU" ? (pc === "UK" ? "GB" : pc) : "";
}

// a location pref meaning 'anywhere in this country' (matches only jobs of that country)
export const COUNTRY_WIDE = {
  india: "IN", "pan india": "IN", "anywhere in india": "IN", "all india": "IN",
  usa: "US", us: "US", "united states": "US", "united states of america": "US", "anywhere in us": "US",
  "anywhere in usa": "US", "anywhere in the us": "US", "anywhere in united states": "US",
  europe: "EU", "anywhere in europe": "EU", eu: "EU", "pan europe": "EU",
};
export const ANYWHERE_LABEL = { IN: "Pan India", US: "Anywhere in US", EU: "Anywhere in Europe" };
export const GENERIC_ANYWHERE = new Set(["", "any", "anywhere", "all", "any location"]);

export const US_STATES = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT",
  delaware: "DE", "district of columbia": "DC", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL",
  indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD",
  massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT",
  nebraska: "NE", nevada: "NV", "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY",
  "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA",
  "rhode island": "RI", "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT",
  vermont: "VT", virginia: "VA", washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY",
};

/** ISO code of a single European country pref ('Germany' -> 'DE'); null otherwise. */
export function countryPrefCode(pref) {
  const c = NAMES[key(pref)];
  return c && EUROPE_CODES.includes(c) ? c : null;
}

// ── Setup location pickers per market ──────────────────────────────────────
// Major US tech metros (city names as postings write them) and the busiest tech states.
export const US_METROS = ["San Francisco", "San Jose", "Palo Alto", "Mountain View", "Sunnyvale", "Menlo Park", "Oakland",
  "Los Angeles", "San Diego", "Irvine", "Seattle", "Bellevue", "Redmond", "Portland", "New York", "Brooklyn",
  "Jersey City", "Boston", "Cambridge", "Austin", "Dallas", "Houston", "San Antonio", "Chicago", "Denver", "Boulder",
  "Atlanta", "Miami", "Arlington", "Reston", "Philadelphia", "Pittsburgh", "Phoenix", "Salt Lake City",
  "Minneapolis", "Detroit", "Raleigh", "Durham", "Charlotte", "Nashville", "Columbus", "Kansas City", "St. Louis",
  "Las Vegas", "Baltimore"];
export const US_STATE_OPTIONS = ["California", "Washington", "New York", "Texas", "Massachusetts", "Illinois", "Colorado",
  "Georgia", "Virginia", "North Carolina", "Florida", "New Jersey", "Pennsylvania", "Oregon", "Arizona", "Utah",
  "Minnesota", "Michigan", "Ohio", "Maryland", "Tennessee"];
export const EU_COUNTRY_OPTIONS = ["Germany", "Netherlands", "United Kingdom", "Ireland", "France", "Spain", "Portugal",
  "Poland", "Sweden", "Denmark", "Finland", "Norway", "Switzerland", "Austria", "Belgium", "Italy", "Czech Republic",
  "Estonia", "Lithuania", "Romania", "Luxembourg"];
export const EU_CITIES = ["Berlin", "Munich", "Hamburg", "Frankfurt", "Cologne", "Stuttgart", "Amsterdam", "Rotterdam",
  "Eindhoven", "The Hague", "London", "Manchester", "Edinburgh", "Cambridge", "Dublin", "Paris", "Lyon", "Madrid",
  "Barcelona", "Lisbon", "Porto", "Warsaw", "Krakow", "Wroclaw", "Stockholm", "Copenhagen", "Helsinki", "Oslo",
  "Zurich", "Geneva", "Vienna", "Brussels", "Milan", "Prague", "Tallinn", "Vilnius", "Bucharest"];
