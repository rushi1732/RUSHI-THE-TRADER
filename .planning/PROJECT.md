# Institutional Gold & Bitcoin Trading Analysis Terminal

## What This Is

A production-quality, multi-strategy quantitative market analysis and paper trading terminal restricted strictly to **GOLD (XAUUSD)** and **BITCOIN (BTCUSD)**. Each instrument runs its own independent live market data feed, multi-timeframe candle aggregator (`1m` to `1d`), eight institutional technical strategy modules, transparent confluence signal engine, persistent single-active-trade paper execution state machine, walk-forward backtester, and interactive TradingView-style candlestick terminal.

## Core Value

Zero-compromise execution discipline and signal integrity: strict **single active trade per instrument**, zero look-ahead bias or historical repainting, unified price sources between charts and paper trade execution, and persistent state recovery across browser refreshes and backend restarts.

## Requirements

### Active

- [ ] **ASSET-01**: Support ONLY `XAUUSD` (Gold Spot) and `BTCUSD` (Bitcoin Spot) with completely independent chart, strategy, signal, and paper-trade state.
- [ ] **STRAT-01..08**: Implement all 8 institutional strategies independently (`SMC Market Structure`, `Order Blocks & FVG`, `ICT Killzones & Sessions (DST-aware)`, `Fibonacci Retracement & ICT OTE`, `Liquidity Sweeps & Turtle Soup`, `Multi-Target Risk-to-Reward`, `RSI(14) Divergence`, `OHLCV-Based Estimated Liquidity Heatmap`).
- [ ] **MTF-01**: Multi-timeframe analysis across `1m`, `5m`, `15m`, `30m`, `1h`, `4h`, `1d` using closed-candle confirmation only (zero look-ahead or repainting).
- [ ] **CONF-01**: Central confluence engine (0–100 score, non-probability framing) gating entries on valid zone, confirmed trigger, positive R:R, non-conflict, and live data integrity.
- [ ] **TRADE-01**: Persistent single-active-trade state machine (`WAITING`, `ANALYZING`, `ENTRY_PENDING`, `ACTIVE_TRADE`, `TP1_HIT`, `TP2_HIT`, `TP3_HIT`, `SL_HIT`, `CLOSED`) with TP1/TP2 update-only rules, TP3/SL closure, conservative gap handling, and SQLite persistence.
- [ ] **CHART-01**: Interactive `lightweight-charts` candlestick interface showing Entry/SL/TP1/TP2/TP3 lines, price labels, entry/risk/reward zones, live price line, and preserved closed-trade levels.
- [ ] **DATA-01**: Dedicated backend market data service with WebSocket streaming (Coinbase/Binance BTCUSD, optional TwelveData/Finnhub), live XAUUSD spot feed (Swissquote BBO + CNBC Spot `XAU=` + GoldBroker/Gold-API fallbacks), UTC sync, dedup, gap detection, and `DATA DELAYED` / `DATA DISCONNECTED` entry lockouts.
- [ ] **PAPER-01**: Paper-trading-only engine with virtual balance, position sizing, max risk guardrails, P&L, drawdown, win/loss stats, session analytics, and unique trade IDs.
- [ ] **NOTIF-01**: Deduplicated browser notifications and optional clear female Web Speech voice alerts (no Telegram).
- [ ] **BACKTEST-01**: Walk-forward historical backtester with zero future-data leakage, realistic spread/slippage, closed-candle confirmation, and clear separation from live paper results.
- [ ] **UI-01**: Institutional dark navy/black + green/red + gold accent interface containing all 11 dashboard sections, Lucide SVG iconography (zero emojis), and responsive layout (`375px` to `1920px`).

### Out of Scope

- Additional trading instruments (forex pairs, indices, equities, altcoins) — explicitly excluded by requirement.
- Live broker execution, real-money orders, deposits, or withdrawals — strict paper-trading-only scope.
- Telegram integration — explicitly excluded by requirement.
- Hardcoded/client-exposed API credentials — all API keys stay backend-only in `.env`.

## Context

- Runtime environment: Windows with Node.js `v26.13.1` (including built-in `node:sqlite` and global `WebSocket`/`fetch`), `npm 11.20.0`, Python 3.12, and Git 2.55.
- Verified live zero-key spot data sources:
  - `XAUUSD`: Swissquote live BBO (`forex-data-feed.swissquote.com/public-quotes/bboquotes/instrument/XAU/USD`), CNBC Spot Gold (`ts-api.cnbc.com/harmony/app/bars/XAU%3D/...`), GoldBroker (`goldbroker.com/api/spot-prices`), Gold-API (`api.gold-api.com/price/XAU`) — all matching spot ~$3652/oz (avoiding COMEX futures `GC=F` basis discrepancy).
  - `BTCUSD`: Coinbase Exchange `BTC-USD` WebSocket (`wss://ws-feed.exchange.coinbase.com`) & REST OHLCV, Binance `BTCUSDT` WS/REST fallback, Kraken `XXBTZUSD` REST fallback.
  - Optional backend `.env` support for TwelveData, Finnhub, and OANDA keys when provided by operator.

## Constraints

- **Data Integrity**: Chart prices and paper trade execution prices MUST originate from the exact same instrument feed and normalized price series.
- **No Look-Ahead**: All strategy, confluence, and backtest engines MUST operate strictly on closed candles (`barTime + timeframeMs <= serverNow`) up to current index `t`.
- **Single Active Trade**: Hard database + state machine invariant preventing >1 open trade per symbol (`XAUUSD`, `BTCUSD`) simultaneously.
- **Security**: Backend-only `.env` credential management; `.env` ignored by Git; never leak keys in API responses or frontend bundle.

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| Full-stack TypeScript monorepo (`backend/` Express+WS+`node:sqlite`, `frontend/` Vite+React+Tailwind+`lightweight-charts`) | End-to-end type safety across strategy/trade/chart layers and zero-native-build SQLite persistence via Node 26 `node:sqlite` | — Pending |
| Spot XAUUSD feed (Swissquote BBO + CNBC `XAU=`) + Coinbase `BTC-USD` WS/REST | Avoids COMEX futures basis mismatch (`GC=F` vs spot) and provides zero-config live ticks + multi-timeframe history while supporting optional TwelveData/OANDA/Finnhub `.env` keys | — Pending |
| Strictly conservative intra-bar/gap execution in paper engine & backtester | Guarantees worst-case SL-first precedence whenever a single bar or price gap spans both SL and a target | — Pending |

## Evolution

This document evolves at phase transitions and milestone boundaries.

---
*Last updated: 2026-12-03 after initialization*
