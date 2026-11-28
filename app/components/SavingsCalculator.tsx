"use client";

import { useId, useState } from "react";
import {
  APY_PERCENT,
  chanceOneIn,
  formatCount,
  formatDollars,
  formatPercent,
  formatPrize,
  POOL_SIZE_INITIAL_INDEX,
  POOL_SIZES,
  poolSizeAt,
  WEEKLY_SPEND,
  weeklyPrize,
  yearOfSaving,
} from "@/lib/calculator";

type SliderProps = {
  id: string;
  label: string;
  /** The value as the page shows it next to the label. */
  display: string;
  /** What a screen reader says for the value. */
  valueText: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
  minLabel: string;
  maxLabel: string;
};

function Slider({ id, label, display, valueText, min, max, step, value, onChange, minLabel, maxLabel }: SliderProps) {
  return (
    <div className="mt-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <label htmlFor={id} className="text-sm font-medium text-muted">
          {label}
        </label>
        <span aria-hidden className="num text-lg font-semibold text-ink">
          {display}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={valueText}
        onChange={(e) => onChange(Number(e.currentTarget.value))}
        className="mt-1 h-9 w-full cursor-pointer rounded-lg accent-brand focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
      />
      <div aria-hidden className="flex justify-between text-xs text-muted">
        <span>{minLabel}</span>
        <span>{maxLabel}</span>
      </div>
    </div>
  );
}

/**
 * "Betting vs LuckySave": a year of weekly tickets next to the same money saved, and the
 * weekly prize a pool's interest could fund on mainnet. Plain arithmetic from
 * lib/calculator.ts; nothing is read from the chain.
 */
export function SavingsCalculator() {
  const id = useId();
  const [weekly, setWeekly] = useState<number>(WEEKLY_SPEND.initial);
  const [poolIndex, setPoolIndex] = useState(POOL_SIZE_INITIAL_INDEX);
  const [apy, setApy] = useState<number>(APY_PERCENT.initial);

  const year = yearOfSaving(weekly);
  const pool = poolSizeAt(poolIndex);
  const prize = weeklyPrize(pool, apy);
  const oneIn = chanceOneIn(year.savedInLuckySave, pool);
  const perWeek = `${formatDollars(year.weekly)} a week`;
  const spent = formatDollars(year.spentOnTickets);
  const saved = formatDollars(year.savedInLuckySave);
  const poolLabel = formatDollars(pool);

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="min-w-0 rounded-3xl border border-line bg-card p-4 shadow-sm min-[400px]:p-5 sm:p-6">
        <h3 className="text-lg font-semibold">A year of tickets, or a year of saving</h3>
        <Slider
          id={`${id}-weekly`}
          label="Your weekly lottery or betting spend"
          display={perWeek}
          valueText={`${perWeek}, ${spent} a year`}
          min={WEEKLY_SPEND.min}
          max={WEEKLY_SPEND.max}
          step={WEEKLY_SPEND.step}
          value={year.weekly}
          onChange={setWeekly}
          minLabel={formatDollars(WEEKLY_SPEND.min)}
          maxLabel={formatDollars(WEEKLY_SPEND.max)}
        />
        <div className="mt-5 grid grid-cols-2 gap-3">
          <div className="min-w-0 rounded-2xl border border-danger/15 bg-danger-soft p-3 min-[400px]:p-4">
            <p className="text-xs font-semibold text-danger">Spent on tickets or bets</p>
            <p className="num mt-1 break-words text-2xl font-semibold text-danger min-[400px]:text-3xl">{spent}</p>
            <p className="mt-1 text-xs leading-snug text-ink/75 sm:text-sm">Gone once you play. Money comes back only if you win.</p>
          </div>
          <div className="min-w-0 rounded-2xl border border-brand/20 bg-brand-soft p-3 min-[400px]:p-4">
            <p className="text-xs font-semibold text-brand-deep">Saved in LuckySave</p>
            <p className="num mt-1 break-words text-2xl font-semibold text-brand-deep min-[400px]:text-3xl">{saved}</p>
            <p className="mt-1 text-xs leading-snug text-ink/75 sm:text-sm">
              Your deposit is never used for prizes. Withdraw it any time the circle is open.
            </p>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-3 rounded-2xl border border-gold/25 bg-gold-soft px-4 py-3">
          <span className="num shrink-0 text-3xl font-semibold text-gold">{year.draws}</span>
          <p className="text-sm leading-snug text-ink">
            draws you can verify, one a week. Every dollar held for a full week is a ticket.
          </p>
        </div>
        <p className="mt-3 text-xs leading-relaxed text-muted">
          Assumes one draw a week. On this devnet demo the main circle draws every 10 minutes, so you can watch one today.
        </p>
      </div>

      <div className="min-w-0 rounded-3xl border border-line bg-card p-4 shadow-sm min-[400px]:p-5 sm:p-6">
        <h3 className="text-lg font-semibold">The prize a pool could fund on mainnet</h3>
        <p className="mt-1 text-sm text-muted">
          The plan: lend the pool&apos;s dollars and turn only the interest into the prize. One saver wins it each week,
          instead of everyone earning a little.
        </p>
        <Slider
          id={`${id}-pool`}
          label="Savings in the pool"
          display={poolLabel}
          valueText={poolLabel}
          min={0}
          max={POOL_SIZES.length - 1}
          step={1}
          value={poolIndex}
          onChange={setPoolIndex}
          minLabel="$10K"
          maxLabel="$10M"
        />
        <Slider
          id={`${id}-apy`}
          label="Yearly interest (APY)"
          display={formatPercent(apy)}
          valueText={`${formatPercent(apy)} a year`}
          min={APY_PERCENT.min}
          max={APY_PERCENT.max}
          step={APY_PERCENT.step}
          value={apy}
          onChange={setApy}
          minLabel={formatPercent(APY_PERCENT.min)}
          maxLabel={formatPercent(APY_PERCENT.max)}
        />
        <div className="mt-5 rounded-2xl bg-gold-soft px-4 py-4">
          <p className="text-sm font-medium text-gold">Weekly prize</p>
          <output htmlFor={`${id}-pool ${id}-apy`} className="num mt-1 block break-words text-4xl font-semibold text-gold">
            {formatPrize(prize)}
          </output>
          <p className="mt-1 text-xs text-ink/70">
            Savings × ((1 + APY)<sup>1/52</sup> − 1): one week of interest on everyone&apos;s savings.
          </p>
        </div>
        {oneIn !== null && (
          <p className="mt-3 text-sm text-ink">
            With {saved} saved in this pool, your chance in each draw would be about 1 in {formatCount(oneIn)}. Most weeks
            you would win nothing, and your savings stay yours.
          </p>
        )}
        <p className="mt-3 rounded-2xl border border-line bg-paper px-4 py-3 text-xs leading-relaxed text-muted">
          <strong className="font-semibold text-ink">On devnet, prizes are sponsor-funded test dollars.</strong> No interest is
          earned yet: lending is the mainnet plan, not built, and it would add lending-protocol risk. Rates change, so this
          is an illustration, not a promise.
        </p>
      </div>
    </div>
  );
}
