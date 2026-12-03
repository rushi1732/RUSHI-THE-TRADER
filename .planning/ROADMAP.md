# Roadmap: Institutional Gold & Bitcoin Trading Analysis Terminal

## Overview

A five-phase implementation delivering an institutional-grade quantitative trading terminal for `XAUUSD` and `BTCUSD`, moving cleanly from reliable market data ingestion and SQLite persistence, through the 8 independent strategy modules and multi-timeframe confluence engine, into the persistent single-active-trade state machine, backtester, interactive `lightweight-charts` terminal UI, and full acceptance/browser verification.

## Phases

- [x] **Phase 1: Foundation, Persistence & Live Market Data Architecture** - Monorepo setup, SQLite persistence, live feeds for XAUUSD & BTCUSD, UTC multi-timeframe candle engine, and freshness monitoring.
- [x] **Phase 2: Eight Institutional Strategies & MTF Confluence Engine** - Independent pure modules for Strategies 1–8, MTF analyzer (`1m..1d`), confluence scoring, and strict validation gating.
- [x] **Phase 3: Paper Trade State Machine, Backtester & Notifications** - Single-active-trade SQLite state machine, conservative fill logic, deduplicated alerts, and zero-lookahead historical backtester.
- [x] **Phase 4: Institutional Terminal Frontend & Live Candlestick Charts** - Dark navy/gold React terminal with `lightweight-charts`, trade zone overlays, and all 11 dashboard sections.
- [x] **Phase 5: Acceptance Test Suite & Live Browser Visual Polish** - Automated verification of all 14 acceptance rules plus multi-viewport browser testing.

## Progress

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Foundation, Persistence & Live Market Data | 1/1 | Complete | 2026-12-03 |
| 2. Eight Institutional Strategies & Confluence | 1/1 | Complete | 2026-12-03 |
| 3. Paper Trade Engine, Backtester & Alerts | 1/1 | Complete | 2026-12-03 |
| 4. Institutional Terminal UI & Charts | 1/1 | Complete | 2026-12-03 |
| 5. Acceptance Tests & Browser Audit | 1/1 | Complete | 2026-12-03 |
