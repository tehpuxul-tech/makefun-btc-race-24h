// TrendDip24 — long-only dip-buying bot for the make.fun 24h BTC scalp race.
// Strategy: buy pullbacks inside an uptrend, one $120 lot at a time (max 8 lots).
//   * Trend filter: only buy while the close sits above a slow 360-bar EMA.
//   * Entry: close dips at least 8 bps below a fast 12-bar EMA.
//   * Per-lot exits: take profit +120 bps, stop loss -80 bps, max hold 240 bars,
//     or sell everything when the close falls back below the slow EMA.
//   * Guards: every order max_slippage_bps 200; sells are aggregated so no sell
//     is ever below the $100 minimum notional unless it empties the position.
// No shorts, no leverage, no clock, no randomness, no network — two runs on the
// same bars produce the same orders.
//
// Dev-window result (official grade-local, process driver, 24h window
// 2026-12-01 18:00 -> 2026-12-02 18:00 UTC): net PnL +$27.65, 63 trades,
// max drawdown 0.86%, fees $4.24 — passes the dev gate (net PnL > $0).
// Cross-check on the 4h race's dev window: +$24.87, 60 trades, maxDD 0.68%.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, OrderInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
const MIN_NOTIONAL = 100_000_000n; // $100 in quote units (1e-6 USDC)
const LOT_USD = 120_000_000n; // $120 per lot
const MAX_LOTS = 8;
const FAST_PERIOD = 12;
const SLOW_PERIOD = 360;
const WARMUP_BARS = 30;
const DIP_BPS = 8;
const TAKE_BPS = 120;
const STOP_BPS = 80;
const MAX_HOLD_BARS = 240;
const MAX_SLIPPAGE_BPS = 200;

interface Lot {
  qty: bigint;
  entryPrice: bigint; // fill price, price_scale 5
  entryBar: number;
}

interface PendingSell {
  lots: Lot[];
}

// Running state, rebuilt from the fills the harness reports each batch.
const lots: Lot[] = [];
const pendingSells = new Map<string, PendingSell>();
let fastEma = 0; // Number: EMA of closes (prices ~6e9, exactly representable)
let slowEma = 0;
let barIndex = -1; // counts batches seen, starting at 0
let orderSeq = 0;
let seenFirstBar = false;

function emaUpdate(prev: number, close: number, period: number): number {
  const k = 2 / (period + 1);
  return close * k + prev * (1 - k);
}

function valueAt(qty: bigint, price: bigint): bigint {
  // qty at qty_scale 8, price at price_scale 5, quote_scale 6
  return (qty * price * 1_000_000n) / 10n ** 13n;
}

function run(): Promise<void> {
  return runBars({
    onBatch(state: BarsState, batch: Batch): OrderInput[] {
      barIndex += 1;
      const k = barIndex;

      // --- Fold in the previous batch's fills -------------------------------
      for (const fill of batch.fills) {
        if (fill.symbol !== SYMBOL) continue;
        if (fill.status === 'filled' && fill.side === 'buy') {
          lots.push({
            qty: BigInt(fill.qty),
            entryPrice: BigInt(fill.price),
            entryBar: k,
          });
        } else if (fill.status === 'filled' && fill.side === 'sell') {
          // Lots were already removed when the sell was issued.
          pendingSells.delete(fill.client_id);
        } else if (fill.status === 'rejected' && fill.side === 'sell') {
          // Restore the lots exactly, so a rejected sell loses nothing.
          const pending = pendingSells.get(fill.client_id);
          if (pending) {
            lots.push(...pending.lots);
            pendingSells.delete(fill.client_id);
          }
        }
      }

      // --- Update indicators from this bar's close --------------------------
      const bar = batch.bars.find((b) => b.symbol === SYMBOL);
      if (bar === undefined) return [];
      const close = BigInt(bar.c);
      const closeNum = Number(close);
      if (!seenFirstBar) {
        seenFirstBar = true;
        fastEma = closeNum;
        slowEma = closeNum;
      } else {
        fastEma = emaUpdate(fastEma, closeNum, FAST_PERIOD);
        slowEma = emaUpdate(slowEma, closeNum, SLOW_PERIOD);
      }

      if (state.warmingUp) return [];
      const orders: OrderInput[] = [];

      // --- Per-lot exits ------------------------------------------------------
      const trendDown = closeNum < slowEma;
      const exitLots: Lot[] = [];
      const keepLots: Lot[] = [];
      for (const lot of lots) {
        const takePrice = (lot.entryPrice * BigInt(10_000 + TAKE_BPS)) / 10_000n;
        const stopPrice = (lot.entryPrice * BigInt(10_000 - STOP_BPS)) / 10_000n;
        if (
          trendDown ||
          close >= takePrice ||
          close <= stopPrice ||
          k - lot.entryBar >= MAX_HOLD_BARS
        ) {
          exitLots.push(lot);
        } else {
          keepLots.push(lot);
        }
      }

      let sellQty = 0n;
      const pending: Lot[] = [];
      const heldQty = lots.reduce((sum, lot) => sum + lot.qty, 0n);
      for (const lot of exitLots) {
        if (valueAt(lot.qty, close) >= MIN_NOTIONAL || lot.qty === heldQty) {
          sellQty += lot.qty;
        } else {
          pending.push(lot);
        }
      }
      if (pending.length > 0) {
        const pendingQty = pending.reduce((sum, lot) => sum + lot.qty, 0n);
        if (valueAt(pendingQty, close) >= MIN_NOTIONAL) {
          sellQty += pendingQty;
          pending.length = 0;
        }
      }
      // Remove exited lots from the live list, keeping the too-small pending ones.
      lots.length = 0;
      lots.push(...keepLots, ...pending);

      if (sellQty > 0n) {
        orderSeq += 1;
        const clientId = `s${k}-${orderSeq}`;
        pendingSells.set(clientId, { lots: exitLots.filter((lot) => !pending.includes(lot)) });
        orders.push({
          side: 'sell',
          symbol: SYMBOL,
          qty: sellQty,
          max_slippage_bps: MAX_SLIPPAGE_BPS,
          client_id: clientId,
        });
      }

      // --- Dip-buy entry ------------------------------------------------------
      if (k > WARMUP_BARS && lots.length < MAX_LOTS) {
        const trendUp = closeNum > slowEma;
        const dipped = closeNum < fastEma * (1 - DIP_BPS / 10_000);
        if (trendUp && dipped) {
          const spend = state.cash < LOT_USD ? state.cash : LOT_USD;
          if (spend >= MIN_NOTIONAL) {
            orderSeq += 1;
            orders.push({
              side: 'buy',
              symbol: SYMBOL,
              notional_quote_units: spend,
              max_slippage_bps: MAX_SLIPPAGE_BPS,
              client_id: `b${k}-${orderSeq}`,
            });
          }
        }
      }

      return orders;
    },
  }).then(() => undefined);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
