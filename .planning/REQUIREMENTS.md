# Requirements: Institutional Gold & Bitcoin Trading Analysis Terminal

**Defined:** 2026-12-03
**Core Value:** Strict single-active-trade discipline per instrument (`XAUUSD`, `BTCUSD`), transparent 8-strategy closed-candle confluence, unified chart/execution pricing, and persistent state across restarts.

## v1 Requirements

### Market Data & Candle Architecture
- [ ] **DATA-01**: Restrict system strictly to `XAUUSD` and `BTCUSD`, each with isolated feeds, candles, strategies, and paper trade state.
- [ ] **DATA-02**: Integrate live WebSocket + REST fallback for `BTCUSD` (Coinbase Exchange WS/REST + Binance/Kraken fallback) and real-time spot `XAUUSD` ticks + historical OHLCV (Swissquote BBO + CNBC Spot `XAU=` + GoldBroker/Gold-API fallback + optional backend env keys for TwelveData/Finnhub/OANDA).
- [ ] **DATA-03**: Aggregate and synchronize UTC candles across all 7 timeframes (`1m`, `5m`, `15m`, `30m`, `1h`, `4h`, `1d`) with duplicate tick prevention, missing-candle gap detection, and strict closed-candle enforcement.
- [ ] **DATA-04**: Monitor provider latency/freshness and display `DATA DELAYED` or `DATA DISCONNECTED`, disabling new trade entries until data integrity is restored.
- [ ] **DATA-05**: Keep all API credentials strictly on the backend in environment variables with zero leakage to frontend code or responses.

### Institutional Strategy & Confluence Engine
- [ ] **STRAT-01**: Implement Strategy 1 (SMC Market Structure: BOS, CHoCH, HH/HL/LH/LL, trend vs consolidation).
- [ ] **STRAT-02**: Implement Strategy 2 (Order Blocks & Fair Value Gaps: bullish/bearish OB & FVG, mitigation/invalidation, Premium/Discount zones).
- [ ] **STRAT-03**: Implement Strategy 3 (ICT Killzones & Sessions with DST-aware IANA timezones: Asia, London, NY, opening ranges, prior session H/L, volatility).
- [ ] **STRAT-04**: Implement Strategy 4 (Fibonacci Retracement & ICT OTE: 0.618, 0.705, 0.786, swing detection, Premium/Discount entry validation).
- [ ] **STRAT-05**: Implement Strategy 5 (Liquidity Sweeps & Turtle Soup: BSL/SSL, EQH/EQL, sweep + rejection/reversal confirmation, validity checks).
- [ ] **STRAT-06**: Implement Strategy 6 (Multi-Target Risk-to-Reward: automatic entry, SL invalidation, TP1/TP2/TP3, R:R gate, paper sizing, max risk protection).
- [ ] **STRAT-07**: Implement Strategy 7 (RSI(14) Divergence: regular & hidden bullish/bearish divergences, swing confirmation, MTF RSI confirmation).
- [ ] **STRAT-08**: Implement Strategy 8 (OHLCV-Based Estimated Liquidity Heatmap: BSL/SSL clusters, SL zones, EQH/EQL magnets, distance calculations, explicitly labeled as OHLCV-estimated).
- [ ] **CONF-01**: Multi-timeframe confluence engine combining all 8 strategies (0–100 transparent score, weights, evidence, timeframe, timestamp; never equating score to win probability; enforcing `WAITING FOR CONFIRMATION` / `WAITING FOR VALID ENTRY ZONE` on incomplete conditions).

### Paper Trading Engine & Persistence
- [ ] **TRADE-01**: Persistent single-active-trade state machine per instrument (`WAITING`, `ANALYZING`, `ENTRY_PENDING`, `ACTIVE_TRADE`, `TP1_HIT`, `TP2_HIT`, `TP3_HIT`, `SL_HIT`, `CLOSED`) persisted in SQLite.
- [ ] **TRADE-02**: Enforce max 1 active trade per instrument; TP1/TP2 update existing trade only; TP3 or SL closes trade; conservative gap/intra-bar ordering (SL-first on ambiguity).
- [ ] **TRADE-03**: Paper-only virtual portfolio tracking balance, position size, realized/unrealized P&L, unique trade IDs, win/loss metrics, max drawdown, average R, strategy performance, and session performance.

### Charts, UI, Notifications & Backtesting
- [ ] **CHART-01**: Interactive `lightweight-charts` OHLC candlestick charts for XAUUSD and BTCUSD with live price line, timeframe switch, Entry/SL/TP1/TP2/TP3 price lines & labels, entry/risk/reward zone overlays, and preserved historical trade markers without clutter.
- [ ] **UI-01**: Dark institutional navy/black + green/red + gold accent terminal with all 11 dashboard sections, signal panel, consistent Lucide SVG icons (zero emojis), and responsive layout.
- [ ] **NOTIF-01**: Deduplicated Browser Notifications + optional clear female Web Speech voice alerts for entry, TP1, TP2, TP3, SL, closure, and data disconnect (no Telegram).
- [ ] **BT-01**: Walk-forward historical backtesting engine with zero look-ahead bias, realistic spread/slippage, closed-candle rules, per-strategy & combined analytics, clearly distinguished from live paper performance.

## Traceability

| Requirement | Phase | Status |
|-------------|-------|--------|
| DATA-01, DATA-02, DATA-03, DATA-04, DATA-05 | Phase 1 | Pending |
| STRAT-01..08, CONF-01 | Phase 2 | Pending |
| TRADE-01, TRADE-02, TRADE-03, NOTIF-01, BT-01 | Phase 3 | Pending |
| CHART-01, UI-01 | Phase 4 | Pending |
| Acceptance Verification & E2E Visual Audit | Phase 5 | Pending |

---
*Requirements defined: 2026-12-03*
*Last updated: 2026-12-03 after initialization*
