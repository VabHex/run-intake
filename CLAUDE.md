# Notes for working on this repository

This is a public repository. Never commit personal information, real weigh-in data, tokens, access keys or passphrases. Test data must be synthetic.

## Layout

- Static site, no build step: `index.html`, `css/styles.css`, ES modules in `js/`, service worker `sw.js`.
- `js/model.js` holds the whole sweat, fluid, sodium and carbohydrate model as pure functions. Every constant names its source in a comment. The README's "How it works", "Sanity checks" and "Sensitivity and limits" sections describe the same model and must be kept in step with it.
- `js/vault.js` holds encryption (PBKDF2-SHA-256 600k + AES-GCM-256), access keys (`RIK1.` prefix), record checking and merging, and GitHub Contents API calls.
- `js/calibration.js` is the calibration UI; `js/app.js` is the calculator page.

## Rules

- Keep the Content Security Policy in `index.html` strict: no inline scripts or styles, no third-party hosts. Network access is `api.github.com` only.
- Show user text with `textContent`, never `innerHTML`.
- Browser storage keys start with `run-intake:` and the IndexedDB database is `run-intake`, because the GitHub Pages origin is shared with other projects.
- The app must refuse public data repositories and classic tokens.
- When the model changes, bump `MODEL_VERSION` in `js/model.js` and the cache name in `sw.js` together, and regenerate the README tables.
- Writing style for page text and docs: plain Australian English, metric units, no em-dashes.

## Tests

- `npm test` runs the unit tests (`tests/model.test.js`, `tests/vault.test.js`).
- `node tests/browser.e2e.mjs` runs the browser test against a fake GitHub (needs Playwright; `PLAYWRIGHT_MODULE` and `CHROME_PATH` can point at an existing install). It must report no console errors or CSP violations.
