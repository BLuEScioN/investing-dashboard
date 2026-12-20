# Investing dashboard

A private research dashboard: themes and tickers, a scorecard, market mood (fear & greed), options, and a portfolio model. Built as a static site and hosted on Cloudflare Pages behind Cloudflare Access, so only the owner can open it.

Snapshot data, not a live feed. Not investment advice.

## Layout

- `site/page.html`: the dashboard page (markup, styles and the research scripts).
- `site/portfolio.js`, `site/mood.js`, `site/options.js`, `site/portfolio.css`: the Portfolio, Market mood and Options tabs.
- `site/chart.js`: the full chart view. Clicking a ticker opens TradingView's Advanced Chart widget (display-only, delayed stock prices, loaded from TradingView only when opened).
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
- by hand from the Actions tab,
- or by a `repository_dispatch` event of type `deploy`.

It reads the API token from the `CLOUDFLARE_API_TOKEN` repo secret and skips the deploy, without failing, when the secret is missing.

## Data refresh

`.github/workflows/refresh-data.yml` ("Refresh data") runs `scripts/refresh.mjs` each weekday evening (01:30 UTC, Tuesday to Saturday). It uses Massive's free Stocks Basic plan (formerly Polygon.io, end-of-day only, 5 requests a minute) through the `MASSIVE_API_KEY` repo secret, and skips cleanly without it. It commits the changes, and the deploy workflow then publishes them.

What it refreshes:
- `site/data/metrics.csv`: price, `as_of`, 50- and 200-day averages, 14-day RSI and 52-week change. Price-based ratios (market cap, P/E, forward P/E, P/S, forward P/S, FCF yield) are rescaled to the new price. Fundamentals and analyst fields keep their snapshot values, and `fund_as_of` records their date.
- `site/data/volatility.json` and `correlations.json`, from the last 90 trading days.
- `site/data/market.json`: S&P 500 vs its 50-day average, stocks vs Treasuries over 20 days, and the junk-bond spread from FRED. The two options readings stay as a snapshot.

Daily closes are kept in `history/closes.csv` (about 400 days; not deployed). The first run downloads every ticker's history, which takes about 17 minutes at the free rate limit. After that, each night is one request per trading day. Saturday's run re-downloads everything so splits are picked up. You can also run it by hand from the Actions tab, with "full" for a complete re-download, or with a `repository_dispatch` event of type `refresh-data` (`client_payload: {"full": true}` for a full re-download).

Fundamentals (`site/data/metrics.csv` columns other than the price fields) and the options files are updated by hand: edit them and push to `main`.

After the prices, the same workflow runs `scripts/signals.mjs`, which applies fixed rules (thresholds at the top of the file) to every stock and writes `site/data/alerts.json` for the Signals tab. `history/signals-state.json` remembers which signals were in force, so each night can say what is new and what cleared. It needs no API key.

`npm test` checks the refresh against a fake API, and the signal rules against made-up price series.

The repo uses SHA-256 git objects, which `actions/checkout` doesn't support, so the workflow checks out with `git init --object-format=sha256` and a shallow fetch.

## Synced holdings

Holdings and cash are always kept in the browser. When the pieces below exist they are also saved to the site's own storage, so they follow you across devices and the nightly job can check them.

- `functions/api/portfolio.js` is a Pages Function at `/api/portfolio`. It stores one JSON document in a Workers KV namespace (`investing-dashboard-portfolio`). Every request must carry a valid Cloudflare Access token for this site, checked against `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` in `wrangler.toml`. Until both are filled in, it answers 503 and the page stays browser-only.
- The deploy workflow runs `node scripts/cloudflare.mjs bind`, which finds or creates the namespace and binds it. That needs "Workers KV Storage: Edit" on `CLOUDFLARE_API_TOKEN`; without it the deploy still goes out, unsynced.
- Stored: ticker, shares, cost, purchase date and account type per lot, plus a cash figure. Cloudflare encrypts KV at rest with keys it holds.

## Portfolio alerts

After the nightly refresh, `scripts/portfolio-alerts.mjs` reads the saved holdings, applies its rules (thresholds in `RULES` at the top: concentration by stock and theme, take profit, tax-loss harvest, and stock signals on things you hold), and emails what is new through Resend. The run after Friday's close sends a weekly summary. Emails give percentages only, never dollar amounts or share counts. Nothing about holdings is committed or logged; what has been sent is remembered in the KV namespace.

Secrets: `RESEND_API_KEY` and `ALERT_EMAIL` (the address to send to; with no verified domain, Resend only delivers to the address of the Resend account). The step skips itself until they exist.
