import React from 'react';
import { DAILY_LIMIT } from '../engine/store';

interface MatrixMeterProps {
  count: number;
  running: boolean;
  paused: boolean;
  ecoMode?: boolean;
}

const CELLS = Array.from({ length: DAILY_LIMIT }, (_, i) => i);

export const MatrixMeter: React.FC<MatrixMeterProps> = React.memo(
  ({ count, running, paused, ecoMode = true }) => {
    const clamped = Math.max(0, Math.min(DAILY_LIMIT, count));
    const full = clamped >= DAILY_LIMIT;
    const pct = Math.round((clamped / DAILY_LIMIT) * 100);

    return (
      <div className="space-y-3">
        {/* 20x5 Precision Matrix representing 100 daily buys */}
        <div
          className="grid grid-cols-20 gap-1 sm:gap-1.5"
          role="img"
          aria-label={`${clamped} of ${DAILY_LIMIT} daily buys completed`}
        >
          {CELLS.map((i) => {
            const done = i < clamped;
            const next = i === clamped && running && !paused;
            return (
              <div
                key={i}
                title={`Buy #${i + 1}`}
                className={`h-2.5 sm:h-3 rounded-[3px] ${
                  done && full
                    ? 'bg-[var(--danger)]'
                    : done
                      ? 'bg-[var(--accent-primary)]'
                      : next
                        ? `bg-[var(--accent-primary)]/45 ${ecoMode ? '' : 'animate-pulse'}`
                        : 'bg-[var(--bg-muted)]'
                }`}
              />
            );
          })}
        </div>

        {/* Subtle summary rail */}
        <div className="flex items-center justify-between text-xs text-[var(--text-muted)] tabular-nums">
          <span>0</span>
          <span>25</span>
          <span>50</span>
          <span>75</span>
          <span className="font-semibold text-[var(--text-primary)]">
            {pct}% · {DAILY_LIMIT} max
          </span>
        </div>
      </div>
    );
  },
);

MatrixMeter.displayName = 'MatrixMeter';
