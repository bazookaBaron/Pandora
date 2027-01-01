// The redesign (src/newui, docs/NEW-UI.md) shows only in a build made with VITE_NEW_UI=1. Off = the site as it was.
// server.js reads the same name at run time, to answer /jobs. `?.` because node tests import this without Vite's env.
export const NEW_UI = import.meta.env?.VITE_NEW_UI === '1'
