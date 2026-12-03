<!-- GSD:project-start source:PROJECT.md -->

## Project

**Institutional Gold & Bitcoin Trading Analysis Terminal**

A production-quality, multi-strategy quantitative market analysis and paper trading terminal restricted strictly to **GOLD (XAUUSD)** and **BITCOIN (BTCUSD)**. Each instrument runs its own independent live market data feed, multi-timeframe candle aggregator (`1m` to `1d`), eight institutional technical strategy modules, transparent confluence signal engine, persistent single-active-trade paper execution state machine, walk-forward backtester, and interactive TradingView-style candlestick terminal.

**Core Value:** Zero-compromise execution discipline and signal integrity: strict **single active trade per instrument**, zero look-ahead bias or historical repainting, unified price sources between charts and paper trade execution, and persistent state recovery across browser refreshes and backend restarts.

### Constraints

- **Data Integrity**: Chart prices and paper trade execution prices MUST originate from the exact same instrument feed and normalized price series.
- **No Look-Ahead**: All strategy, confluence, and backtest engines MUST operate strictly on closed candles (`barTime + timeframeMs <= serverNow`) up to current index `t`.
- **Single Active Trade**: Hard database + state machine invariant preventing >1 open trade per symbol (`XAUUSD`, `BTCUSD`) simultaneously.
- **Security**: Backend-only `.env` credential management; `.env` ignored by Git; never leak keys in API responses or frontend bundle.

<!-- GSD:project-end -->

<!-- GSD:stack-start source:STACK.md -->

## Technology Stack

Technology stack not yet documented. Will populate after codebase mapping or first phase.
<!-- GSD:stack-end -->

<!-- GSD:conventions-start source:CONVENTIONS.md -->

## Conventions

Conventions not yet established. Will populate as patterns emerge during development.
<!-- GSD:conventions-end -->

<!-- GSD:architecture-start source:ARCHITECTURE.md -->

## Architecture

Architecture not yet mapped. Follow existing patterns found in the codebase.
<!-- GSD:architecture-end -->

<!-- GSD:skills-start source:skills/ -->

## Project Skills

No project skills found. Add skills to any of: `.agents/skills/`, `.agents/skills/`, `.cursor/skills/`, `.github/skills/`, or `.codex/skills/` with a `SKILL.md` index file.
<!-- GSD:skills-end -->

<!-- GSD:workflow-start source:GSD defaults -->

## GSD Workflow Enforcement

Before using Edit, Write, or other file-changing tools, start work through a GSD command so planning artifacts and execution context stay in sync.

Use these entry points:
- `/gsd-quick` for small fixes, doc updates, and ad-hoc tasks
- `/gsd-debug` for investigation and bug fixing
- `/gsd-execute-phase` for planned phase work

Do not make direct repo edits outside a GSD workflow unless the user explicitly asks to bypass it.
<!-- GSD:workflow-end -->

<!-- GSD:profile-start -->

## Developer Profile

> Profile not yet configured. Run `/gsd-profile-user` to generate your developer profile.
> This section is managed by `generate-claude-profile` -- do not edit manually.
<!-- GSD:profile-end -->
