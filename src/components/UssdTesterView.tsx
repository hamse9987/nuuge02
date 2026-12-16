import React, { useState } from 'react';
import { classifyPopup, parseReceipt, POPUP_METADATA, PopupKind } from '../core/popups';
import { formatThousands } from '../core/numbers';

export const UssdTesterView: React.FC = React.memo(() => {
  const [rawText, setRawText] = useState('');
  const kind = classifyPopup(rawText);
  const meta = POPUP_METADATA[kind];
  const receipt = kind === PopupKind.SUCCESS ? parseReceipt(rawText) : null;

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-display text-xl font-bold text-[var(--text-primary)] tracking-tight">
          USSD pop-up classifier
        </h2>
        <p className="text-sm text-[var(--text-muted)] mt-0.5">
          Paste any real Somali eDahab USSD pop-up text from your Android phone to verify its classification and receipt extraction.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <label className="block text-xs font-medium text-[var(--text-muted)]">
              Real eDahab USSD Pop-up Text (supports stacked ---------- answers)
            </label>
            {rawText && (
              <button
                type="button"
                onClick={() => setRawText('')}
                className="text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                Clear
              </button>
            )}
          </div>

          <textarea
            rows={6}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            className="w-full p-4 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-sm font-mono-tabular text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
            placeholder="Ku dheji (Paste) fariinta rasmiga ah ee ka soo baxda eDahab USSD..."
          />
        </div>

        <div className="lg:col-span-5 bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl p-5 space-y-5">
          <div>
            <div className="text-xs font-medium text-[var(--text-muted)]">Classified Kind</div>
            <div className="mt-1 font-display text-xl font-bold text-[var(--accent-primary)]">
              {rawText.trim() ? meta.label : 'Waiting for USSD text'}
            </div>
            <p className="mt-1 text-sm text-[var(--text-primary)]">
              {rawText.trim()
                ? meta.action
                : 'Paste an eDahab response on the left to inspect its parsed action.'}
            </p>
          </div>

          <div className="border-t border-[var(--border-hairline)] pt-4 space-y-3">
            <div className="text-xs font-medium text-[var(--text-muted)]">Extracted Receipt (B only)</div>
            <div className="grid grid-cols-3 gap-3">
              <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                <div className="text-xs text-[var(--text-muted)]">Tix ID</div>
                <div className="mt-1 text-sm font-semibold font-mono-tabular text-[var(--text-primary)] truncate">
                  {receipt?.tix ?? '—'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                <div className="text-xs text-[var(--text-muted)]">Bought</div>
                <div className="mt-1 text-sm font-semibold font-mono-tabular text-[var(--text-primary)] truncate">
                  {receipt?.shillings != null ? `${formatThousands(receipt.shillings)}` : '—'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)]">
                <div className="text-xs text-[var(--text-muted)]">Balance</div>
                <div className="mt-1 text-sm font-semibold font-mono-tabular text-[var(--text-primary)] truncate">
                  {receipt?.balance != null ? `${formatThousands(receipt.balance)}` : '—'}
                </div>
              </div>
            </div>
          </div>

          <div className="border-t border-[var(--border-hairline)] pt-4 text-xs text-[var(--text-muted)] leading-relaxed">
            Safety invariant: <span className="font-semibold text-[var(--text-primary)]">B (ka sarrifatay)</span> is
            always matched before <span className="font-semibold text-[var(--text-primary)]">A (ka sarrifanaysaa)</span> so the
            PIN is never typed into a completed receipt.
          </div>
        </div>
      </div>
    </div>
  );
});
