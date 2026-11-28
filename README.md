# Tapeline

View-only live tape for 5-minute / 15-minute / 1-hour BTC and ETH up/down rounds.
Static site (no build, no backend, no keys). Everything runs in the browser from public APIs:

- Coinbase Exchange websocket (ticker + matches) and REST candles/trades
- Kraken websocket ticker (blended into the "Exchanges" price)
- Polymarket Gamma + CLOB public endpoints for UP/DOWN prices (falls back to labeled model odds)
- TradingView Lightweight Charts (vendored, Apache-2.0)

**It never places orders, connects a wallet, or stores credentials.** The BUY buttons are a share/payout calculator that links to the market page on Polymarket.
Independent project, not affiliated with Polymarket, Coinbase, Kraken or Kalshi. Not financial advice.
