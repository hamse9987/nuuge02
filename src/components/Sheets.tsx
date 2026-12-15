import React, { useEffect, useState } from 'react';
import { X, Check, AlertTriangle } from 'lucide-react';
import { formatThousands, normalizeExchanger, parseAmount, prettyNumber } from '../core/numbers';
import { DAILY_LIMIT, SimCard } from '../engine/store';

interface SheetShellProps {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

const SheetShell: React.FC<SheetShellProps> = ({ title, subtitle, onClose, children, footer }) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4">
      <div
        className="w-full sm:max-w-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-150"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sheet-title"
      >
        <div className="sm:hidden w-10 h-1.5 rounded-full bg-[var(--border-hairline)] mx-auto mt-3" />
        <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-3">
          <div>
            <h2 id="sheet-title" className="font-display text-lg font-bold text-[var(--text-primary)]">
              {title}
            </h2>
            {subtitle && (
              <p className="mt-1 text-sm text-[var(--text-muted)] leading-relaxed">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="min-h-[40px] min-w-[40px] -mr-2 flex items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="px-6 py-3">{children}</div>
        {footer && <div className="px-6 pb-6 pt-3 flex items-center justify-end gap-3">{footer}</div>}
      </div>
    </div>
  );
};

/* ---------------- Amount Sheet ---------------- */
export const AmountSheet: React.FC<{
  currentAmount: number;
  onClose: () => void;
  onSave: (amount: number) => void;
}> = ({ currentAmount, onClose, onSave }) => {
  const [raw, setRaw] = useState(currentAmount > 0 ? String(currentAmount) : '');
  const parsed = parseAmount(raw);

  return (
    <SheetShell
      title="Amount per buy"
      subtitle="Shillings sent on every try, to every exchanger number."
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 text-sm font-medium rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-muted)] transition-colors whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!parsed}
            onClick={() => parsed && onSave(parsed)}
            className="px-5 py-2.5 text-sm font-semibold rounded-xl bg-[var(--accent-primary)] text-white hover:bg-[var(--accent-hover)] disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            Save amount
          </button>
        </>
      }
    >
      <div className="relative">
        <input
          type="text"
          inputMode="numeric"
          autoFocus
          value={raw}
          onChange={(e) => setRaw(e.target.value.replace(/\D/g, '').slice(0, 12).replace(/^0+/, ''))}
          placeholder="Geli lacagta SLSH"
          className="w-full px-4 py-3.5 pr-16 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xl font-bold font-mono-tabular text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
        />
        <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-semibold tracking-wide text-[var(--text-muted)]">
          SLSH
        </span>
      </div>
      <div className="mt-3 flex items-center justify-between text-xs text-[var(--text-muted)]">
        <span>Formatted: {parsed ? `${formatThousands(parsed)} SLSH` : 'Enter an amount above 0'}</span>
        <div className="flex items-center gap-1.5">
          {[11000, 22000, 55000].map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setRaw(String(preset))}
              className="px-2 py-1 rounded-lg bg-[var(--bg-muted)] hover:bg-[var(--accent-tint)] hover:text-[var(--accent-tint-fg)] font-mono-tabular transition-colors"
            >
              {formatThousands(preset)}
            </button>
          ))}
        </div>
      </div>
    </SheetShell>
  );
};

/* ---------------- Buyer SIM Sheet ---------------- */
export const SimSheet: React.FC<{
  sims: SimCard[];
  selectedSubId: number;
  countsBySub: Record<number, number>;
  onSelect: (subId: number) => void;
  onUpdateSimNumber: (subId: number, simNumber: string) => void;
  onResetSimCount: (subId: number) => void;
  onClose: () => void;
}> = ({
  sims,
  selectedSubId,
  countsBySub,
  onSelect,
  onUpdateSimNumber,
  onResetSimCount,
  onClose,
}) => {
  const [editingSubId, setEditingSubId] = useState<number | null>(null);
  const [draftNumber, setDraftNumber] = useState('');

  return (
    <SheetShell
      title="Buy with Android SIM"
      subtitle={`Each SIM has ${DAILY_LIMIT} buys a day. When Auto-switch SIM is On, Nuuge switches automatically using your saved PIN and continues.`}
      onClose={onClose}
      footer={
        <button
          type="button"
          onClick={onClose}
          className="px-5 py-2.5 text-sm font-semibold rounded-xl bg-[var(--accent-primary)] text-white hover:bg-[var(--accent-hover)] transition-colors"
        >
          Done
        </button>
      }
    >
      <div className="divide-y divide-[var(--border-hairline)] rounded-xl border border-[var(--border-hairline)] overflow-hidden">
        {sims.map((sim) => {
          const count = countsBySub[sim.subId] ?? 0;
          const isFull = count >= DAILY_LIMIT;
          const selected = selectedSubId === sim.subId;
          const isEditing = editingSubId === sim.subId;
          return (
            <div
              key={sim.subId}
              className={`px-4 py-3.5 transition-colors space-y-2 ${
                selected ? 'bg-[var(--accent-tint)]/50' : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-muted)]/50'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onSelect(sim.subId)}
                  className="flex-1 flex items-center gap-3 text-left min-w-0"
                >
                  <span
                    className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                      selected
                        ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white'
                        : 'border-[var(--border-hairline)]'
                    }`}
                  >
                    {selected && <Check className="w-3 h-3 stroke-[3]" />}
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[var(--text-primary)] truncate">
                      {sim.label}
                    </div>
                    <div className="text-xs text-[var(--text-muted)] font-mono-tabular">
                      Slot {sim.slot} · {sim.carrier}
                    </div>
                  </div>
                </button>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span
                    className={`text-sm font-semibold font-mono-tabular ${
                      isFull ? 'text-[var(--danger)]' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {isFull ? `Full (${DAILY_LIMIT})` : `${count}/${DAILY_LIMIT}`}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingSubId(isEditing ? null : sim.subId);
                      setDraftNumber(sim.number);
                    }}
                    className="px-2 py-1 text-xs rounded-lg bg-[var(--bg-muted)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
                  >
                    {sim.number ? 'Edit' : 'Add #'}
                  </button>
                  {count > 0 && (
                    <button
                      type="button"
                      onClick={() => onResetSimCount(sim.subId)}
                      title="Reset today's count for this SIM"
                      className="px-2 py-1 text-xs rounded-lg bg-[var(--bg-muted)] text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>

              {isEditing && (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="tel"
                    value={draftNumber}
                    onChange={(e) => setDraftNumber(e.target.value.replace(/[^\d+\s-]/g, '').slice(0, 18))}
                    placeholder="Geli lambarka SIM-kan"
                    className="flex-1 px-3 py-1.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xs font-mono-tabular text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateSimNumber(sim.subId, draftNumber.trim());
                      setEditingSubId(null);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[var(--accent-primary)] text-white text-xs font-semibold"
                  >
                    Save
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </SheetShell>
  );
};

/* ---------------- PIN Sheet ---------------- */
export const PinSheet: React.FC<{
  hasPin: boolean;
  onClose: () => void;
  onSave: (pin: string) => void;
}> = ({ hasPin, onClose, onSave }) => {
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = () => {
    if (!/^\d{4,8}$/.test(pin)) {
      setError('The PIN must be 4 to 8 digits.');
      return;
    }
    if (pin !== again) {
      setError('The two PINs do not match.');
      return;
    }
    onSave(pin);
  };

  return (
    <SheetShell
      title={hasPin ? 'Change eDahab PIN' : 'Set eDahab PIN'}
      subtitle="Kept locally on your device only and scrubbed from all logs. Typed into the eDahab pop-up automatically."
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 text-sm font-medium rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-muted)] transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!pin || !again}
            onClick={handleSubmit}
            className="px-5 py-2.5 text-sm font-semibold rounded-xl bg-[var(--accent-primary)] text-white hover:bg-[var(--accent-hover)] disabled:opacity-40 transition-colors"
          >
            Save PIN
          </button>
        </>
      }
    >
      <div className="space-y-3">
        <div>
          <label className="block text-xs font-medium text-[var(--text-muted)] mb-1.5">PIN (4–8 digits)</label>
          <input
            type="password"
            inputMode="numeric"
            autoFocus
            value={pin}
            onChange={(e) => {
              setPin(e.target.value.replace(/\D/g, '').slice(0, 8));
              setError(null);
            }}
            placeholder="Geli PIN-kaaga (4–8 lambar)"
            className="w-full px-4 py-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-base font-mono-tabular text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[var(--text-muted)] mb-1.5">Confirm PIN</label>
          <input
            type="password"
            inputMode="numeric"
            value={again}
            onChange={(e) => {
              setAgain(e.target.value.replace(/\D/g, '').slice(0, 8));
              setError(null);
            }}
            placeholder="Ku celi PIN-kaaga"
            className="w-full px-4 py-3 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-base font-mono-tabular text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
          />
        </div>
        {error && <p className="text-xs font-medium text-[var(--danger)]">{error}</p>}
      </div>
    </SheetShell>
  );
};

/* ---------------- Exchanger Number Sheet ---------------- */
export const ExchangerSheet: React.FC<{
  initialNumber: string | null;
  existingNumbers: string[];
  onClose: () => void;
  onSave: (nineDigits: string) => void;
}> = ({ initialNumber, existingNumbers, onClose, onSave }) => {
  const [text, setText] = useState(initialNumber ? `0${initialNumber}` : '');
  const [error, setError] = useState<string | null>(null);

  const handleSave = () => {
    const normalized = normalizeExchanger(text);
    if (!normalized) {
      setError('Geli 9-ka lambar ee Somtel oo sax ah.');
      return;
    }
    if (normalized !== initialNumber && existingNumbers.includes(normalized)) {
      setError(`${prettyNumber(normalized)} is already in your queue.`);
      return;
    }
    onSave(normalized);
  };

  return (
    <SheetShell
      title={initialNumber ? 'Edit exchanger' : 'Add exchanger'}
      subtitle="Geli lambarka sariflaha Somtel ee aad rabto inaad ka sarrifato."
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 text-sm font-medium rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-muted)] transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!text.trim()}
            onClick={handleSave}
            className="px-5 py-2.5 text-sm font-semibold rounded-xl bg-[var(--accent-primary)] text-white hover:bg-[var(--accent-hover)] disabled:opacity-40 transition-colors"
          >
            {initialNumber ? 'Save' : 'Add exchanger'}
          </button>
        </>
      }
    >
      <input
        type="tel"
        autoFocus
        value={text}
        onChange={(e) => {
          setText(e.target.value.replace(/[^\d+\s-]/g, '').slice(0, 16));
          setError(null);
        }}
        placeholder="Geli lambarka sariflaha"
        className="w-full px-4 py-3.5 rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-xl font-bold font-mono-tabular text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
      />
      {error && <p className="mt-2 text-xs font-medium text-[var(--danger)]">{error}</p>}
    </SheetShell>
  );
};

/* ---------------- Confirm / Alert Dialog ---------------- */
export const ConfirmDialog: React.FC<{
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel?: () => void;
}> = ({ title, body, confirmLabel, cancelLabel, destructive, onConfirm, onCancel }) => {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
      <div
        className="w-full max-w-sm bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl shadow-2xl p-6"
        role="alertdialog"
        aria-modal="true"
      >
        <div className="flex items-start gap-3">
          {destructive && (
            <div className="w-10 h-10 rounded-xl bg-[var(--danger-tint)] text-[var(--danger)] flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
          )}
          <div>
            <h3 className="font-display text-base font-bold text-[var(--text-primary)]">{title}</h3>
            <p className="mt-1.5 text-sm text-[var(--text-muted)] leading-relaxed">{body}</p>
          </div>
        </div>
        <div className="mt-6 flex items-center justify-end gap-2.5">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2 text-sm font-medium rounded-xl text-[var(--text-muted)] hover:bg-[var(--bg-muted)] transition-colors"
            >
              {cancelLabel || 'Cancel'}
            </button>
          )}
          <button
            type="button"
            onClick={onConfirm}
            className={`px-4 py-2 text-sm font-semibold rounded-xl text-white transition-colors ${
              destructive
                ? 'bg-[var(--danger)] hover:opacity-90'
                : 'bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
