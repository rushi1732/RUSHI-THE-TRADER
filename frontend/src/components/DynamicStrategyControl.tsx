import { AlertTriangle, CheckCircle2, RotateCcw, Save, SlidersHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  ACTIVE_STRATEGY_IDS,
  DEFAULT_ENABLED_STRATEGIES,
  STRATEGY_DISPLAY_NAMES,
  STRATEGY_WEIGHTS,
  getAvailableStrategyWeight,
  getEnabledStrategyIds,
  type AssetSymbol,
  type ConfluenceSignal,
  type EnabledStrategiesConfig,
  type StrategyId,
} from '../../../shared/types';

interface DynamicStrategyControlProps {
  symbol: AssetSymbol;
  savedConfig: EnabledStrategiesConfig;
  signal: ConfluenceSignal;
  onSaveConfig: (symbol: AssetSymbol, nextConfig: EnabledStrategiesConfig) => Promise<void>;
  onResetConfig: (symbol: AssetSymbol) => Promise<void>;
}

const STRATEGY_DESCRIPTIONS: Record<StrategyId, string> = {
  smc_structure: 'BOS, CHoCH, HH/HL/LH/LL & closed-candle trend/range structure',
  ob_fvg: 'Order Blocks, Fair Value Gaps (fill %), mitigation & OB/FVG overlap',
  rsi_divergence: 'RSI(14) Regular & Hidden Bullish/Bearish divergences + invalidation',
};

export function DynamicStrategyControl({
  symbol,
  savedConfig,
  signal,
  onSaveConfig,
  onResetConfig,
}: DynamicStrategyControlProps) {
  const [draft, setDraft] = useState<EnabledStrategiesConfig>(savedConfig);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'warn'; text: string } | null>(null);

  useEffect(() => {
    setDraft(savedConfig);
  }, [
    symbol,
    savedConfig.smc_structure,
    savedConfig.ob_fvg,
    savedConfig.rsi_divergence,
  ]);

  const draftIds = getEnabledStrategyIds(draft);
  const draftCount = draftIds.length;
  const draftAvailable = getAvailableStrategyWeight(draft);
  const isDirty =
    draft.smc_structure !== savedConfig.smc_structure ||
    draft.ob_fvg !== savedConfig.ob_fvg ||
    draft.rsi_divergence !== savedConfig.rsi_divergence;
  const isAllDefault =
    savedConfig.smc_structure && savedConfig.ob_fvg && savedConfig.rsi_divergence;

  const handleToggle = (id: StrategyId) => {
    setFeedback(null);
    const currentlyOn = draft[id];
    if (currentlyOn && draftCount <= 1) {
      setFeedback({
        kind: 'warn',
        text: 'At least one strategy must remain enabled. Disable protection blocked removing the last module.',
      });
      return;
    }
    setDraft((prev) => ({ ...prev, [id]: !currentlyOn }));
  };

  const handleSave = async () => {
    if (draftCount === 0) {
      setFeedback({ kind: 'warn', text: 'At least one strategy must remain enabled.' });
      return;
    }
    setSaving(true);
    setFeedback(null);
    try {
      await onSaveConfig(symbol, draft);
      setFeedback({
        kind: 'ok',
        text: `Saved ${draftCount}/3 strategy configuration for ${symbol} (${draftAvailable} pts available).`,
      });
    } catch (err) {
      setFeedback({ kind: 'warn', text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      setDraft({ ...DEFAULT_ENABLED_STRATEGIES });
      await onResetConfig(symbol);
      setFeedback({
        kind: 'ok',
        text: `Reset ${symbol} to all three strategies (100 pts available).`,
      });
    } catch (err) {
      setFeedback({ kind: 'warn', text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section
      aria-label="Dynamic Strategy Control"
      className="border border-[#1c283d] bg-[#0b111d]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1c283d] px-4 py-3">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 text-[#d4a84f]" />
          <h2 className="text-xs font-semibold tracking-wider text-slate-100 uppercase">
            DYNAMIC STRATEGY CONTROL ({symbol})
          </h2>
          <span className="border border-[#d4a84f]/45 bg-[#d4a84f]/10 px-2 py-0.5 font-mono-num text-[10px] font-semibold text-[#f0cf88] uppercase">
            Active Strategies: {signal.activeStrategyCount}/3
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={saving || (isAllDefault && !isDirty)}
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 border border-[#253653] bg-[#080d17] px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:border-[#d4a84f]/60 hover:text-[#f0cf88] disabled:opacity-45"
          >
            <RotateCcw className="h-3 w-3" />
            Reset to All Three
          </button>
          <button
            type="button"
            disabled={saving || draftCount === 0}
            onClick={handleSave}
            className={`inline-flex items-center gap-1.5 border px-3 py-1 text-[11px] font-semibold transition-colors disabled:opacity-50 ${
              isDirty
                ? 'border-[#d4a84f] bg-[#d4a84f] text-[#060910] hover:bg-[#e1b862]'
                : 'border-[#d4a84f]/50 bg-[#d4a84f]/15 text-[#f0cf88] hover:bg-[#d4a84f]/25'
            }`}
          >
            <Save className="h-3 w-3" />
            {saving ? 'Saving...' : isDirty ? 'Save Configuration *' : 'Save Configuration'}
          </button>
        </div>
      </div>

      <div className="space-y-3 p-4">
        {/* Independent ON/OFF Switches */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {ACTIVE_STRATEGY_IDS.map((id) => {
            const on = draft[id];
            const savedOn = savedConfig[id];
            const weight = STRATEGY_WEIGHTS[id];
            return (
              <div
                key={id}
                className={`flex items-start justify-between gap-3 border p-3 transition-colors ${
                  on
                    ? 'border-[#253653] bg-[#080d17]'
                    : 'border-[#162033] bg-[#060910] opacity-75'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-white">
                      {STRATEGY_DISPLAY_NAMES[id]}
                    </span>
                    <span className="border border-[#1c283d] bg-[#0b111d] px-1.5 py-0.5 font-mono-num text-[10px] text-[#e9c273]">
                      {weight} pts
                    </span>
                    {!savedOn && !on && (
                      <span className="border border-slate-600/40 bg-slate-800/60 px-1.5 py-0.5 text-[9px] font-semibold text-slate-400 uppercase">
                        DISABLED
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[10px] leading-snug text-slate-400">
                    {STRATEGY_DESCRIPTIONS[id]}
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={on}
                  aria-label={`Toggle ${STRATEGY_DISPLAY_NAMES[id]}`}
                  onClick={() => handleToggle(id)}
                  className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 cursor-pointer items-center border transition-colors focus:outline-none focus:ring-1 focus:ring-[#d4a84f] ${
                    on
                      ? 'border-emerald-500/60 bg-emerald-500/25'
                      : 'border-[#273854] bg-[#0c1322]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform transition-transform ${
                      on ? 'translate-x-5 bg-emerald-400' : 'translate-x-1 bg-slate-500'
                    }`}
                  />
                </button>
              </div>
            );
          })}
        </div>

        {/* Dynamic Scoring & Current Configuration Summary */}
        <div className="grid grid-cols-2 gap-2 border border-[#172235] bg-[#080d17] p-3 text-xs sm:grid-cols-5">
          <div>
            <span className="block text-[9px] text-slate-400 uppercase">Active Strategies</span>
            <span className="font-mono-num font-bold text-white">
              {signal.activeStrategyCount} / 3
              {isDirty && (
                <span className="ml-1 text-[10px] text-amber-300">(draft {draftCount}/3)</span>
              )}
            </span>
          </div>
          <div>
            <span className="block text-[9px] text-slate-400 uppercase">Available Score</span>
            <span className="font-mono-num font-bold text-[#e9c273]">
              {signal.availableScore} pts
              {isDirty && (
                <span className="ml-1 text-[10px] text-amber-300">→ {draftAvailable}</span>
              )}
            </span>
          </div>
          <div>
            <span className="block text-[9px] text-slate-400 uppercase">Earned Score</span>
            <span className="font-mono-num font-bold text-white">
              {signal.earnedScore} / {signal.availableScore}
            </span>
          </div>
          <div>
            <span className="block text-[9px] text-slate-400 uppercase">Confirmation %</span>
            <span className="font-mono-num font-bold text-emerald-300">
              {signal.confirmationPct}%
            </span>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <span className="block text-[9px] text-slate-400 uppercase">Symbol Scope</span>
            <span className="text-[11px] font-medium text-slate-300">
              {symbol} Independent
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-slate-400">Current Configuration:</span>
            {signal.enabledStrategyNames.map((name) => (
              <span
                key={name}
                className="border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300"
              >
                {name}
              </span>
            ))}
          </div>

          {signal.activeStrategyCount < 3 && (
            <span className="text-[10px] text-amber-300">
              Narrower reliability: {signal.activeStrategyCount}/3 enabled ({signal.availableScore} pts max vs 100 pts for 3/3)
            </span>
          )}
        </div>

        {feedback && (
          <div
            className={`flex items-center gap-2 border px-3 py-2 text-[11px] ${
              feedback.kind === 'warn'
                ? 'border-amber-500/45 bg-amber-500/10 text-amber-200'
                : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
            }`}
          >
            {feedback.kind === 'warn' ? (
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}
      </div>
    </section>
  );
}
