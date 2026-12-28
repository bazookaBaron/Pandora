// The market pages, their tab and links show only in a build made with VITE_MARKET=1 (the API has its own MARKET_ENABLED).
// `?.` because node tests import this without Vite's env.
export const MARKET_ENABLED = import.meta.env?.VITE_MARKET === '1'
