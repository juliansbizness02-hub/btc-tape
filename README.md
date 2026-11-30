# Tapeline

View-only live tape for 5-minute / 15-minute / 1-hour / 4-hour crypto up/down rounds, with model-based signals and a Polymarket + Kalshi markets list.
Static site (no build, no backend, no keys). Everything runs in the browser from public APIs:

- Coinbase Exchange websocket (matches) + REST candles/trades. Only the asset you are viewing is streamed.
- Kraken websocket ticker (blended into the "Exchanges" price where Kraken lists the pair)
- Polymarket Gamma + CLOB public endpoints: live Up/Down prices for BTC/ETH/SOL/XRP/DOGE/BNB/HYPE/ZEC at 5m/15m/1h/4h, plus hourly/daily "above $X" ladders
- Kalshi public market data (no CORS), published as `kalshi.json` on the `data` branch (see below)
- TradingView Lightweight Charts (vendored, Apache-2.0)

**It never places orders, connects a wallet, or stores credentials.** Signals are model-based estimates, not financial advice.

## Signals (transparent)
model P(up) = Φ((price − line) / (price · σ · √time_left)), σ = realized vol (5s bins, last 10 min). Compared with the Polymarket ask.
BUY only when edge ≥ 5¢, the last-minute move and 30s order flow agree, spread ≤ 6¢, ask between 8¢ and 92¢, not in the first 20s or last 30s. EXIT marker when the signal flips or the edge is gone. Each signal is scored at round end (hit/miss, kept in localStorage).

## Kalshi data
`scripts/fetch_kalshi.py` reads only public Kalshi endpoints (no auth). `scripts/push_kalshi_data.sh [seconds]` publishes the result to the `data` branch as a single force-pushed commit; the page reads `raw.githubusercontent.com/<repo>/data/kalshi.json` (CORS `*`).
`scripts/kalshi-workflow.yml` is a GitHub Actions version (cron every 5 min). Move it to `.github/workflows/kalshi.yml` once a token with the `workflow` scope is available.


## Options Desk
View-only dashboard for Max's Robinhood $10 options auto-trader: [Options Desk](https://juliansbizness02-hub.github.io/btc-tape/desk/).
`scripts/fetch_options_desk.py` builds a sanitized `options-desk.json` (Yahoo public quotes + `/workspace/options` ledger, no account numbers or order IDs). `scripts/push_options_desk.sh` publishes it to the `data` branch without touching `kalshi.json`. The page cannot place orders.
