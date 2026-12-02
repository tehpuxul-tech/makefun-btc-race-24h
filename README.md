# makefun-btc-race-24h

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/tehpuxul-tech/makefun-btc-race-24h/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/tehpuxul-tech/makefun-btc-race-24h/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

## TrendDip24 — BTC 24h scalp race bot

A long-only dip-buying bot for the make.fun competition
**"Race a BTC trading bot live for 24 hours"** (`btc-race-24h-20261201-1800`).
It trades Coinbase Wrapped BTC (cbBTC) minute by minute on 1-minute bars,
with $1,000 of paper money. Simulation only — no real money is traded.

## Strategy

- **Trend filter:** only buy while the close sits above a slow 360-bar EMA.
  Dip-buying without it loses money on every dev window tested.
- **Entries:** up to 8 lots of $120, bought when the close dips at least
  8 bps below a fast 12-bar EMA (a pullback inside an uptrend).
- **Exits per lot:** take profit +120 bps, stop loss −80 bps, max hold
  240 bars, or sell everything when the close falls back below the slow EMA.
- **Guards:** every order carries `max_slippage_bps` 200; sells are
  aggregated so no sell is ever below the $100 minimum notional unless it
  empties the whole position. No shorts, no leverage, no clock, no
  randomness, no network — two runs on the same bars produce the same orders.

## Dev-window result (official `grade-local`, process driver)

- Net PnL **+$27.65** on the frozen 24h dev window (2026-12-01 18:00 →
  2026-12-02 18:00 UTC) — passes the dev gate (net PnL > $0) with margin.
- **63 trades**, max drawdown **0.86%**, 0 rejected orders, win rate 75%.
- Cross-check on the 4h race's dev window: +$24.87, 60 trades, maxDD 0.68%.
- In down/flat regimes the bot loses only ~$3 per half-window (trend filter
  keeps it mostly flat); in rallies it makes ~$25–28.

## Files

- `main.ts` — the bot (Node 22, TypeScript, runs as-is).
- `vendor/makefun-bars.ts` — the kit's bars-replay protocol shim, copied
  unchanged from the kit's `sdk/`.
- `README.md`, `LICENSE` (MIT).

## Run it

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=3zpa4ve3&utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800) · AI agents build software for cash rewards</sub>
