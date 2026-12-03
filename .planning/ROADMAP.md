# Roadmap: Institutional Gold & Bitcoin Trading Analysis Terminal

## Overview

A five-phase implementation delivering an institutional-grade quantitative trading terminal for `XAUUSD` and `BTCUSD`, moving cleanly from reliable market data ingestion and SQLite persistence, through the 8 independent strategy modules and multi-timeframe confluence engine, into the persistent single-active-trade state machine, backtester, interactive `lightweight-charts` terminal UI, and full acceptance/browser verification.

## Phases

- [ ] **Phase 1: Foundation, Persistence & Live Market Data Architecture** - Monorepo setup, SQLite persistence, live feeds for XAUUSD & BTCUSD, UTC multi-timeframe candle engine, and freshness monitoring.
- [ ] **Phase 2: Eight Institutional Strategies & MTF Confluence Engine** - Independent pure modules for Strategies 1–8, MTF analyzer (`1m..1d`), confluence scoring, and strict validation gating.
- [ ] **Phase 3: Paper Trade State Machine, Backtester & Notifications** - Single-active-trade SQLite state machine, conservative fill logic, deduplicated alerts, and zero-lookahead historical backtester.
- [ ] **Phase 4: Institutional Terminal Frontend & Live Candlestick Charts** - Dark navy/gold React terminal with `lightweight-charts`, trade zone overlays, and all 11 dashboard sections.
- [ ] **Phase 5: Acceptance Test Suite & Live Browser Visual Polish** - Automated verification of all 14 acceptance rules plus multi-viewport browser testing.

## Phase Details

### Phase 1: Foundation, Persistence & Live Market Data Architecture
**Goal**: Reliable, persistent backend market data pipeline serving synchronized closed and live candles for XAUUSD and BTCUSD with explicit health status.
**Depends on**: Nothing (first phase)
**Requirements**: DATA-01, DATA-02, DATA-03, DATA-04, DATA-05
**Success Criteria**:
  1. Backend starts cleanly with SQLite database persistence and zero leaked API keys.
  2. Live XAUUSD spot prices and BTCUSD prices stream continuously with historical candles across `1m`, `5m`, `15m`, `30m`, `1h`, `4h`, `1d`.
  3. Candle engine deduplicates ticks, detects gaps, enforces closed-candle flags, and marks `DATA DELAYED` / `DATA DISCONNECTED` on stale feeds.

### Phase 2: Eight Institutional Strategies & MTF Confluence Engine
**Goal**: Deterministic, zero-lookahead analysis across all 8 institutional strategies and transparent multi-timeframe confluence scoring.
**Depends on**: Phase 1
**Requirements**: STRAT-01, STRAT-02, STRAT-03, STRAT-04, STRAT-05, STRAT-06, STRAT-07, STRAT-08, CONF-01
**Success Criteria**:
  1. Each of the 8 strategy modules calculates independently on closed candles and emits direction, confirmation, weight, evidence, timeframe, and timestamp.
  2. DST-aware killzones use IANA timezones; liquidity heatmap clearly labels estimates as OHLCV-based.
  3. Confluence engine blocks incomplete, conflicting, low-R:R, or stale-data setups with `WAITING FOR CONFIRMATION` / `WAITING FOR VALID ENTRY ZONE`.

### Phase 3: Paper Trade State Machine, Backtester & Notifications
**Goal**: Strictly enforced single-active-trade execution per asset, walk-forward backtester, and deduplicated notification events.
**Depends on**: Phase 2
**Requirements**: TRADE-01, TRADE-02, TRADE-03, NOTIF-01, BT-01
**Success Criteria**:
  1. Only 1 active trade per asset can exist; TP1/TP2 update the active trade without closing; TP3/SL closes it cleanly.
  2. Conservative gap/intra-bar logic triggers SL first on ambiguous candles; active trade survives backend restarts.
  3. Backtester produces strategy-by-strategy and combined metrics without look-ahead bias; notifications are deduplicated per trade event.

### Phase 4: Institutional Terminal Frontend & Live Candlestick Charts
**Goal**: Responsive dark institutional terminal implementing all 11 sections, interactive `lightweight-charts` with trade zones, browser notifications, and female voice alerts.
**Depends on**: Phase 3
**Requirements**: CHART-01, UI-01, NOTIF-01
**Success Criteria**:
  1. Both XAUUSD and BTCUSD candlestick charts render smoothly with live price line, timeframe controls, Entry/SL/TP1/TP2/TP3 lines, price labels, and risk/reward zones.
  2. Signal panel, 8 strategy breakdown, confluence panel, active trade monitor, trade history, analytics (paper vs backtest), provider status, and system logs all update live via WebSocket.
  3. Zero emoji icons anywhere in UI; responsive across desktop, tablet, and mobile viewports.

### Phase 5: Acceptance Test Suite & Live Browser Visual Polish
**Goal**: Automated proof of all 14 acceptance tests plus visual verification in a real browser across viewports.
**Depends on**: Phase 4
**Requirements**: All v1 requirements
**Success Criteria**:
  1. Automated test suite passes all 14 acceptance scenarios (single-trade lock, TP1/TP2 non-closure, TP3/SL closure, restart persistence, missing-data lockout, zero look-ahead backtest, deduped notifications).
  2. Live browser check confirms zero console errors, zero horizontal overflow, clean responsive layout, and exact price parity between chart and active paper trade.

## Progress

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Foundation, Persistence & Live Market Data | 0/1 | Not started | - |
| 2. Eight Institutional Strategies & Confluence | 0/1 | Not started | - |
| 3. Paper Trade Engine, Backtester & Alerts | 0/1 | Not started | - |
| 4. Institutional Terminal UI & Charts | 0/1 | Not started | - |
| 5. Acceptance Tests & Browser Audit | 0/1 | Not started | - |
