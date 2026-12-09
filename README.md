# Investing dashboard

A private research dashboard: themes and tickers, a scorecard, market mood (fear & greed), options, and a portfolio model. Built as a static site and hosted on Cloudflare Pages behind Cloudflare Access, so only the owner can open it.

Snapshot data, not a live feed. Not investment advice.

## Layout

- `site/page.html`: the dashboard page (markup, styles and the research scripts).
- `site/portfolio.js`, `site/mood.js`, `site/options.js`, `site/portfolio.css`: the Portfolio, Market mood and Options tabs.
- `site/data/`: the data snapshot. `datasets.json` maps each dataset id to its file; `params.json` holds the portfolio dial defaults.
- `runtime/`: `dash-lite.js`, a small stand-in for the `dash` API the page scripts use (datasets, calcs, drawings, params), plus the base design tokens and the HTML shell.
- `scripts/build.mjs`: assembles `dist/`.

Holdings and cash you enter are kept in your browser's localStorage. They never leave the browser and are not in this repo.

## Run locally

```sh
npm ci
npm run serve   # builds dist/ and serves it on http://localhost:8080
```

## Deploy

`.github/workflows/deploy-pages.yml` builds the site and runs `wrangler pages deploy` to the Pages project `investing-dashboard`:

- on every push to `main`,
- after any workflow listed under `workflow_run` finishes successfully on `main` (commits made with the Actions token don't trigger `push`), so a future data-refresh workflow should be named `Refresh data` or added to that list,
- or by hand from the Actions tab.

It reads the API token from the `CLOUDFLARE_API_TOKEN` repo secret and skips the deploy, without failing, when the secret is missing.

## Refresh the data

Replace the files in `site/data/` and push to `main`.

The repo uses SHA-256 git objects, which `actions/checkout` doesn't support, so the workflow checks out with `git init --object-format=sha256` and a shallow fetch.
