# Requirements: Institutional Gold & Bitcoin Trading Analysis Terminal

**Defined:** 2026-12-03
**Core Value:** Strict single-active-trade discipline per instrument (`XAUUSD`, `BTCUSD`), transparent 8-strategy closed-candle confluence, unified chart/execution pricing, and persistent state across restarts.

## v1 Requirements

### Market Data & Candle Architecture
- [x] **DATA-01**: Restrict system strictly to `XAUUSD` and `BTCUSD`, each with isolated feeds, candles, strategies, and paper trade state.
- [x] **DATA-02**: Integrate live WebSocket + REST fallback for `BTCUSD` (Coinbase Exchange WS/REST + Binance/Kraken fallback) and real-time spot `XAUUSD` ticks + historical OHLCV (Swissquote BBO + CNBC Spot `XAU=` + GoldBroker/Gold-API fallback + optional backend env keys for TwelveData/Finnhub/OANDA).
- [x] **DATA-03**: Aggregate and synchronize UTC candles across all 7 timeframes (`1m`, `5m`, `15m`, `30m`, `1h`, `4h`, `1d`) with duplicate tick prevention, missing-candle gap detection, and strict closed-candle enforcement.
- [x] **DATA-04**: Monitor provider latency/freshness and display `DATA DELAYED` or `DATA DISCONNECTED`, disabling new trade entries until data integrity is restored.
- [x] **DATA-05**: Keep all API credentials strictly on the backend in environment variables with zero leakage to frontend code or responses.

### Institutional Strategy & Confluence Engine
- [x] **STRAT-01**: Implement Strategy 1 (SMC Market Structure: BOS, CHoCH, HH/HL/LH/LL, trend vs consolidation).
- [x] **STRAT-02**: Implement Strategy 2 (Order Blocks & Fair Value Gaps: bullish/bearish OB & FVG, mitigation/invalidation, Premium/Discount zones).
- [x] **STRAT-03**: Implement Strategy 3 (ICT Killzones & Sessions with DST-aware IANA timezones: Asia, London, NY, opening ranges, prior session H/L, volatility).
- [x] **STRAT-04**: Implement Strategy 4 (Fibonacci Retracement & ICT OTE: 0.618, 0.705, 0.786, swing detection, Premium/Discount entry validation).
- [x] **STRAT-05**: Implement Strategy 5 (Liquidity Sweeps & Turtle Soup: BSL/SSL, EQH/EQL, sweep + rejection/reversal confirmation, validity checks).
- [x] **STRAT-06**: Implement Strategy 6 (Multi-Target Risk-to-Reward: automatic entry, SL invalidation, TP1/TP2/TP3, R:R gate, paper sizing, max risk protection).
- [x] **STRAT-07**: Implement Strategy 7 (RSI(14) Divergence: regular & hidden bullish/bearish divergences, swing confirmation, MTF RSI confirmation).
- [x] **STRAT-08**: Implement Strategy 8 (OHLCV-Based Estimated Liquidity Heatmap: BSL/SSL clusters, SL zones, EQH/EQL magnets, distance calculations, explicitly labeled as OHLCV-estimated).
- [x] **CONF-01**: Multi-timeframe confluence engine combining all 8 strategies (0–100 transparent score, weights, evidence, timeframe, timestamp; never equating score to win probability; enforcing `WAITING FOR CONFIRMATION` / `WAITING FOR VALID ENTRY ZONE` on incomplete conditions).

### Paper Trading Engine & Persistence
- [x] **TRADE-01**: Persistent single-active-trade state machine per instrument (`WAITING`, `ANALYZING`, `ENTRY_PENDING`, `ACTIVE_TRADE`, `TP1_HIT`, `TP2_HIT`, `TP3_HIT`, `SL_HIT`, `CLOSED`) persisted in SQLite.
- [x] **TRADE-02**: Enforce max 1 active trade per instrument; TP1/TP2 update existing trade only; TP3 or SL closes trade; conservative gap/intra-bar ordering (SL-first on ambiguity).
- [x] **TRADE-03**: Paper-only virtual portfolio tracking balance, position size, realized/unrealized P&L, unique trade IDs, win/loss metrics, max drawdown, average R, strategy performance, and session performance.

### Charts, UI, Notifications & Backtesting
- [x] **CHART-01**: Interactive `lightweight-charts` OHLC candlestick charts for XAUUSD and BTCUSD with live price line, timeframe switch, Entry/SL/TP1/TP2/TP3 price lines & labels, entry/risk/reward zone overlays, and preserved historical trade markers without clutter.
- [x] **UI-01**: Dark institutional navy/black + green/red + gold accent terminal with all 11 dashboard sections, signal panel, consistent Lucide SVG icons (zero emojis), and responsive layout.
- [x] **NOTIF-01**: Deduplicated Browser Notifications + optional clear female Web Speech voice alerts for entry, TP1, TP2, TP3, SL, closure, and data disconnect (no Telegram).
- [x] **BT-01**: Walk-forward historical backtesting engine with zero look-ahead bias, realistic spread/slippage, closed-candle rules, per-strategy & combined analytics, clearly distinguished from live paper performance.

## Traceability

| Requirement | Phase | Status |
|-------------|-------|--------|
| DATA-01, DATA-02, DATA-03, DATA-04, DATA-05 | Phase 1 | Complete |
| STRAT-01..08, CONF-01 | Phase 2 | Complete |
| TRADE-01, TRADE-02, TRADE-03, NOTIF-01, BT-01 | Phase 3 | Complete |
| CHART-01, UI-01 | Phase 4 | Complete |
| Acceptance Verification & E2E Visual Audit | Phase 5 | Complete |
| PIP-01, PIP-02, VAL-01, MGMT-01, CHART-02, RISK-01, BT-02 | Phase 6 | Complete |
| MTF-01, MTF-02, MTF-03, UI-02 | Phase 7 | Complete |
| STRAT3-01, MTF7-01, PAPER5M-01, PRESET-01, UI3-01 | Phase 8 | Complete |
| RSI3-01, RSI3-02, RSI3-03 | Phase 9 | Complete |
| CONF2-01, CONF2-02, CONF2-03 | Phase 10 | Complete |
| DYN-01, DYN-02, DYN-03, DYN-04 | Phase 11 | Complete |

### Phase 6: Fixed SL & Multi-Target Engine Requirements
- [x] **PIP-01**: Hard 150-pip maximum SL ceiling (`<= 150p` / `1R`, never exceeding 150p) with `2R / 3R / 4R` multi-targets (up to `300 / 450 / 600` pips) across signal engine, paper trades, and backtester.
- [x] **PIP-02**: XAUUSD `$0.10/pip` (`$0.01` precision) and BTCUSD `$10.00/pip` default (runtime/provider configurable).
- [x] **VAL-01**: Evaluate primary, 5m LTF, and aligned OB/FVG/OTE invalidations within `<= 150p`, and reject setups whose structural invalidation requires `> 150p` SL or fails volatility/friction thresholds.
- [x] **MGMT-01**: Strict single active trade per asset with configurable TP1/TP2 partial close percentages and remaining position preservation until TP3 or SL full close.
- [x] **CHART-02**: Chart levels for ENTRY, STOP LOSS - 150 PIPS, TP1 - 300 PIPS, TP2 - 450 PIPS, TP3 - 600 PIPS with exact price, pip distance, trade status, hit state, and remaining position %.
- [x] **RISK-01**: Configurable max risk per trade, daily loss lockout, max drawdown lockout, anti-martingale sizing, and stale-data entry block.
- [x] **BT-02**: Independent XAUUSD & BTCUSD 150/300/450/600p backtesting reporting TP1/TP2/TP3/SL hit rates, average R, profit factor, max drawdown, gross vs friction vs net P&L.

### Phase 7: All-7-Timeframe (1D–1M) 8-Strategy Consensus & Anti-SL Protection
- [x] **MTF-01**: Evaluate all 8 strategies across all 7 timeframes (`1d, 4h, 1h, 30m, 15m, 5m, 1m`) using strictly closed bars and causal slicing in both live evaluation and historical walk-forward backtests.
- [x] **MTF-02**: Require `>= 4/7` TF consensus, `1d/4h` macro trend protection, closed-candle rejection in OB/FVG, Fib OTE, and Liquidity Sweeps, and overextension guardrails (>1.7x ATR from EMA20).
- [x] **MTF-03**: Enforce volatility-calibrated structural stops (`>= 60p` XAU / `>= 50p` BTC, `<= 150p` max cap), noise-hint fallback recovery, `<0.75R` opposing liquidity cluster filter, and `BTC` 500-bar native `30m`/`4h` + `XAU` weekend `1d` bar sanitization.
- [x] **UI-02**: Display live `All-7 Timeframe Consensus (1D – 1M)` strip and per-strategy `7-TF Matrix` alignment pills in Confluence Engine and Eight Strategy Matrix views.

### Phase 8: Three-Strategy Institutional Matrix, 7-TF Table & 5M Paper Engine
- [x] **STRAT3-01**: Remove the 5 unwanted strategies (`ict_killzones`, `fibonacci_ote`, `risk_targets`, `rsi_divergence`, `liquidity_heatmap`); keep strictly `SMC Market Structure`, `Order Blocks & FVG`, and `Liquidity Sweeps & Turtle Soup`, each exposing `bullishEvidence`, `bearishEvidence`, `confirmed`, `unconfirmedConditions`, `dataQuality`, and `explanation`.
- [x] **MTF7-01**: Analyze all 7 timeframes (`1D`, `4H`, `1H` context; `30M`, `15M` intermediate; `5M` entry evaluation; `1M` supplementary) and render the dedicated Multi-Timeframe Analysis Table (`1D`–`1M`) with Market Direction, BOS/CHoCH, OB Status, FVG Status, Liquidity Sweep Status, Candle Confirmation, Data Quality, and Bias.
- [x] **PAPER5M-01**: Enforce `5M` closed-candle educational Paper Signal Engine requiring SMC + OB/FVG + Liquidity Sweep (or documented OB/FVG confluence + BOS + MTF/1M alternative evidence), explicit `CONFLICT` vs `WAITING` handling, non-repainting closed candles, and audit decision logging.
- [x] **PRESET-01**: Configurable `150` SL / `200` TP1 / `300` TP2 / `500` TP3 pip research presets (`1.33R / 2.00R / 3.33R`) with explicit pips vs points vs `$` price-unit breakdown separately for `XAUUSD` (`$0.10/pip`, `$0.01/pt`) and `BTCUSD` (`$10.00/pip` default, `$1.00/pt`, configurable).
- [x] **UI3-01**: Clean 3-card `THREE INSTITUTIONAL STRATEGY MATRIX`, 7-TF `Multi-Timeframe Analysis Table`, `5M Paper Signal Terminal`, updated `Trade History` headers, and 3-strategy `Historical Backtest (Simulated)` table verified cleanly in headless Chromium.

### Phase 9: Strategy Replacement — RSI(14) DIVERGENCE
- [x] **RSI3-01**: Completely remove `liquiditySweeps.ts`, BSL/SSL/Turtle Soup/failed breakout code, types, backtest entries, confluence gates, and UI labels (`Select-String` zero matches).
- [x] **RSI3-02**: Implement closed-candle non-repainting `rsiDivergence.ts` (Period `14`, Close) across all 7 timeframes detecting Regular Bullish/Bearish, Hidden Bullish/Bearish, price & RSI swings, invalidation, and `70/50/30` references without OB/OS-only entries.
- [x] **RSI3-03**: Update `StrategyGrid.tsx` card 3 to `RSI(14) DIVERGENCE` (RSI value, Bull/Bear & Regular/Hidden status, Price & RSI swing points, Confirmation, Timeframe Evidence, Latest Update) and update `MultiTimeframeTable.tsx` & 3-strategy backtester table.

### Phase 10: Strategy Direction Conflict Resolution & WHY NO TRADE? Diagnostics
- [x] **CONF2-01**: Separate `finalDirection`, `confirmedDirection`, `historicalEvidence`, `currentCandleEvidence`, `bullishEvidence`, and `bearishEvidence` on `StrategyOutput` and render cleanly in every card of `StrategyGrid.tsx`.
- [x] **CONF2-02**: Detect conflicting bullish/bearish evidence inside `smcStructure.ts`, `obFvg.ts`, and `rsiDivergence.ts`, marking unresolved states `MIXED` (`confirmed: false`, `confirmedDirection: NONE`), while never treating historical swings/zones as current trade signals.
- [x] **CONF2-03**: Enforce strict 3/3 confirmation gates (`WAITING` if any required strategy unconfirmed, `CONFLICT` if HTF and 5M or strategies oppose), generate `whyNoTrade` report in `signalValidator.ts`, and render `<WhyNoTradePanel />` (`WHY NO TRADE?`).

### Phase 11: Dynamic Strategy Selection System Requirements
- [x] **DYN-01**: Independent ON/OFF switches in `DynamicStrategyControl.tsx` for `SMC Market Structure` (`36`), `Order Blocks & FVG` (`34`), and `RSI(14) DIVERGENCE` (`30`), preventing disabling all 3 (`>= 1` required in UI, API HTTP 400, and DB), plus `Save Configuration` and `Reset to All Three`.
- [x] **DYN-02**: Dynamic scoring (`36`, `34`, `30`, `70`, `66`, `64`, `100` availableScore; earnedScore; confirmationPct) and strict exclusion of disabled strategies across `mtfAnalyzer.ts`, `confluenceEngine.ts`, `signalValidator.ts`, `StrategyGrid.tsx`, and `WhyNoTradePanel.tsx` with lower-coverage disclosure for 1/3 and 2/3 configurations.
- [x] **DYN-03**: Persistent SQLite (`strategy_configs`) + `MemoryStore` configuration per symbol (`XAUUSD`, `BTCUSD` independently) restored on page reload and backend restart via `GET/POST /api/config/strategies` and `strategyConfig:updated` WebSocket event.
- [x] **DYN-04**: Combination-scoped walk-forward backtester (`strategyConfigKey`, `strategyConfigLabel`, standalone rows filtered strictly to enabled modules) and isolated `Backtest History by Strategy Combination` display verified across all 7 combinations (`11/11` tests + live Playwright audit).

---
*Requirements defined: 2026-12-03*
*Last updated: 2026-12-28 after Phase 11 verification*
