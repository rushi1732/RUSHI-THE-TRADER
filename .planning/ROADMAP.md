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

### Phase 6: Fixed SL (150 Pips) & Multi-Target (300/450/600 Pips) Engine
**Goal**: Enforce fixed 150-pip SL (1R) and 300/450/600-pip TP1/TP2/TP3 (2R/3R/4R) with instrument-specific pip definitions, structural SL compatibility validation, daily loss & drawdown caps, enhanced chart overlays, and TP1/TP2/TP3/SL backtest hit rates.
**Depends on**: Phase 5
**Requirements**: PIP-01, PIP-02, VAL-01, MGMT-01, CHART-02, RISK-01, BT-02
**Success Criteria**:
  1. XAUUSD uses $0.10/pip ($0.01 precision) and BTCUSD defaults to $10.00/pip (configurable) across signal calculation, paper trades, backtests, and charts.
  2. Structural invalidation SL is capped strictly at <= 150 pips (1R, never > 150p) with 2R/3R/4R multi-targets; setups requiring > 150p SL are rejected.
  3. Charts show ENTRY, STOP LOSS - 150 PIPS, TP1 - 300 PIPS, TP2 - 450 PIPS, TP3 - 600 PIPS with exact price, pip distance, target hit status, and remaining position percentage.
  4. Backtester reports TP1, TP2, TP3, and SL hit rates net of spread & slippage separately for XAUUSD and BTCUSD.
