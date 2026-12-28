# Institutional Gold & Bitcoin Trading Analysis Terminal

## Progress

| Phase | Plans Complete | Status | Completed |
|-------|----------------|--------|-----------|
| 1. Foundation, Persistence & Live Market Data | 1/1 | Complete | 2026-12-03 |
| 2. Eight Institutional Strategies & Confluence | 1/1 | Complete | 2026-12-03 |
| 3. Paper Trade Engine, Backtester & Alerts | 1/1 | Complete | 2026-12-03 |
| 4. Institutional Terminal UI & Charts | 1/1 | Complete | 2026-12-03 |
| 5. Acceptance Tests & Browser Audit | 1/1 | Complete | 2026-12-03 |
| 6. Fixed SL (150p) & Multi-Target (300/450/600p) Engine | 1/1 | Complete | 2026-12-03 |
| 7. All-7-Timeframe (1D–1M) 8-Strategy Consensus & SL Reduction | 1/1 | Complete | 2026-12-12 |
| 8. Three-Strategy Institutional Matrix, 7-TF Table & 5M Paper Engine | 1/1 | Complete | 2026-12-27 |
| 9. Strategy Replacement: RSI(14) DIVERGENCE | 1/1 | Complete | 2026-12-28 |
| 10. Strategy Conflict Resolution & WHY NO TRADE? Panel | 1/1 | Complete | 2026-12-28 |
| 11. Dynamic Strategy Selection System | 1/1 | Complete | 2026-12-28 |

### Phase 6: Fixed SL (150 Pips) & Multi-Target (300/450/600 Pips) Engine
**Goal**: Enforce fixed 150-pip SL (1R) and 300/450/600-pip TP1/TP2/TP3 (2R/3R/4R) with instrument-specific pip definitions, structural SL compatibility validation, daily loss & drawdown caps, enhanced chart overlays, and TP1/TP2/TP3/SL backtest hit rates.
**Depends on**: Phase 5
**Requirements**: PIP-01, PIP-02, VAL-01, MGMT-01, CHART-02, RISK-01, BT-02
**Success Criteria**:
  1. XAUUSD uses $0.10/pip ($0.01 precision) and BTCUSD defaults to $10.00/pip (configurable) across signal calculation, paper trades, backtests, and charts.
  2. Structural invalidation SL is capped strictly at <= 150 pips (1R, never > 150p) with 2R/3R/4R multi-targets; setups requiring > 150p SL are rejected.
  3. Charts show ENTRY, STOP LOSS - 150 PIPS, TP1 - 300 PIPS, TP2 - 450 PIPS, TP3 - 600 PIPS with exact price, pip distance, target hit status, and remaining position percentage.
  4. Backtester reports TP1, TP2, TP3, and SL hit rates net of spread & slippage separately for XAUUSD and BTCUSD.

### Phase 7: All-7-Timeframe (1D–1M) 8-Strategy Consensus & SL Reduction
**Goal**: Run all 8 institutional strategies coherently across all 7 timeframes (`1d, 4h, 1h, 30m, 15m, 5m, 1m`), eliminate counter-trend `1d/4h` traps and premature tight-SL whipsaws, deliver causal multi-TF walk-forward backtests, and surface the live 7-TF strategy consensus matrix in the terminal UI.
**Depends on**: Phase 6
**Requirements**: MTF-01, MTF-02, MTF-03, UI-02
**Success Criteria**:
  1. `timeframeMatrix` evaluates all 8 strategy IDs across all 7 timeframes (`1d`–`1m`) without future-bar leakage.
  2. Counter-macro setups opposing strong `1d`/`4h` structure, overextended ATR chases (>1.7x ATR), unconfirmed OB/FVG/OTE bounces, and `<0.75R` opposing liquidity walls are rejected cleanly.
  3. Sub-10p noise hints fall back cleanly to valid structural swings within `[50p/60p, 150p]` cap, while `BtcProvider` supplies 300–500 native bars across all 7 timeframes and `XauProvider` sanitizes flat weekend daily bars.
  4. Confluence panel and Strategy Grid render the 7-TF matrix transparently with zero console/page errors or responsive horizontal overflow across `320px`–`1920px`.

### Phase 8: Three-Strategy Institutional Matrix, 7-TF Table & 5M Paper Engine
**Goal**: Streamline the platform to strictly 3 institutional strategies (`SMC Market Structure`, `Order Blocks & FVG`, `Liquidity Sweeps & Turtle Soup`), provide a dedicated 7-timeframe analysis table (`1D`–`1M`), enforce closed-candle `5M` educational paper signals with explicit `WAITING`/`CONFLICT` states, and expose configurable `150/200/300/500`p research presets distinguishing pips, points, and price units across `XAUUSD` and `BTCUSD`.
**Depends on**: Phase 7
**Requirements**: STRAT3-01, MTF7-01, PAPER5M-01, PRESET-01, UI3-01
**Success Criteria**:
  1. Strictly the 3 required strategies (`smc_structure`, `ob_fvg`, `liquidity_sweeps`) exist in code, tests, backtester, and UI (`THREE INSTITUTIONAL STRATEGY MATRIX` + 3 cards only; the 5 unwanted strategies and heatmap removed completely).
  2. Multi-Timeframe Analysis Table independently evaluates all 7 timeframes (`1D`–`1M`) displaying Market Direction, BOS/CHoCH, Order Block Status, FVG Status, Liquidity Sweep Status, Candle Confirmation, Data Quality, and Bias.
  3. Final Paper Signal Terminal strictly evaluates `5M` closed candles, surfaces `WAITING` vs `CONFLICT` vs `BUY`/`SELL`, logs every decision, and prevents incomplete-candle or stale/missing-data signals.
  4. Configurable `150/200/300/500`p (`1.33R/2.00R/3.33R`) research presets distinguish pips, points, and `$` price units separately for `XAUUSD` (`$0.10/pip`, `$0.01/pt`) and `BTCUSD` (`$10.00/pip` default, `$1.00/pt`, configurable) without implying live profit guarantees.

### Phase 9: Strategy Replacement — RSI(14) DIVERGENCE
**Goal**: Completely remove `Liquidity Sweeps & Turtle Soup` and replace it across engine, backtester, MTF table, API/types, tests, and dashboard UI with non-repainting closed-candle `RSI(14) DIVERGENCE`.
**Depends on**: Phase 8
**Requirements**: RSI3-01, RSI3-02, RSI3-03
**Success Criteria**:
  1. Zero active references to `liquidity_sweeps`, `Liquidity Sweeps`, `Turtle Soup`, `BSL`/`SSL` pools, or failed-breakout sweeps remain in source code or UI.
  2. `RSI(14) DIVERGENCE` computes independently across all 7 timeframes on closed candles (Period `14`, Source `Close`), detecting Regular Bullish, Regular Bearish, Hidden Bullish, Hidden Bearish, price & RSI swings, invalidation, and blocking OB/OS-only (`70`/`30`) signals.
  3. Three Institutional Strategy Matrix renders strictly `SMC Market Structure`, `Order Blocks & FVG`, and `RSI(14) DIVERGENCE`, with Multi-Timeframe Table displaying per-TF `RSI(14) Divergence` and passing full automated tests & live Playwright audit.

### Phase 10: Strategy Direction Conflict Resolution & WHY NO TRADE? Diagnostics
**Goal**: Eliminate ambiguity between historical and current candle evidence across all 3 strategies, expose `MIXED` states on unresolved intra-strategy conflicts, enforce strict 3/3 confirmation and HTF-vs-5M `CONFLICT` gates, and add a dedicated `WHY NO TRADE?` UI panel.
**Depends on**: Phase 9
**Requirements**: CONF2-01, CONF2-02, CONF2-03
**Success Criteria**:
  1. Every strategy outputs and renders separated `Final Direction`, `Confirmed Direction`, `Current Candle Evidence`, `Historical Evidence`, `Bullish Evidence`, and `Bearish Evidence`.
  2. Unresolved conflicting evidence inside a strategy yields `MIXED` (`confirmedDirection: NONE`); historical swings/zones never trigger false `BUY`/`SELL` signals.
  3. Dedicated `WHY NO TRADE?` section surfaces consolidated decision (`BUY | SELL | WAITING | CONFLICT`), blocking conditions, unconfirmed modules, and HTF-vs-5M conflicts, passing `typecheck`, `build`, `10/10` tests, and live Playwright verification.

### Phase 11: Dynamic Strategy Selection System
**Goal**: Enable independent ON/OFF selection across the 3 institutional strategies per symbol (`XAUUSD`, `BTCUSD`) with dynamic confluence scoring (`36/34/30/70/66/64/100`), disabled-module exclusion from active confirmation/conflict gates, persistent SQLite storage across refreshes/restarts, `Reset to All Three`, and strategy-combination-isolated walk-forward backtests.
**Depends on**: Phase 10
**Requirements**: DYN-01, DYN-02, DYN-03, DYN-04
**Success Criteria**:
  1. `DYNAMIC STRATEGY CONTROL` UI panel renders independent switches (`SMC Market Structure`, `Order Blocks & FVG`, `RSI(14) DIVERGENCE`), active count, dynamic Available/Earned/Confirmation %, enabled names, `Save Configuration`, and `Reset to All Three`, blocking disabling all strategies (`HTTP 400` + UI/DB guards).
  2. Confluence, Signal Validator, and MTF Analyzer exclude disabled modules from gates, conflicts, scoring, and `WHY NO TRADE?` failure counts; `Three Institutional Strategy Matrix` marks disabled cards `DISABLED` / `EXCLUDED FROM CONFLUENCE`.
  3. `XAUUSD` and `BTCUSD` persist separate selections across browser refreshes and backend restarts via SQLite (`strategy_configs`).
  4. Walk-forward backtester executes strictly enabled strategies and isolates results in `Backtest History by Strategy Combination` without mixing combinations; `11/11` acceptance tests & live Playwright audit pass cleanly.
