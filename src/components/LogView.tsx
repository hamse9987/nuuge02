import React, { useMemo, useState } from 'react';
import { Download, Trash2, Search } from 'lucide-react';
import { LogEntry, LogLevel } from '../engine/store';
import { ConfirmDialog } from './Sheets';

interface LogViewProps {
  logs: LogEntry[];
  onClearLogs: () => void;
}

export const LogView: React.FC<LogViewProps> = React.memo(({ logs, onClearLogs }) => {
  const [filter, setFilter] = useState<'all' | LogLevel>('all');
  const [query, setQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return logs.filter((entry) => {
      if (filter !== 'all' && entry.level !== filter) return false;
      if (!q) return true;
      return (
        entry.message.toLowerCase().includes(q) ||
        entry.tag.toLowerCase().includes(q)
      );
    });
  }, [logs, filter, query]);

  const handleExport = () => {
    const lines = logs.map((e) => {
      const ts = new Date(e.at).toISOString();
      return `[${ts}] [${e.level.toUpperCase()}] (${e.tag}) ${e.message}`;
    });
    const content = lines.length > 0 ? lines.join('\n') : '(Nuuge activity log is empty)';
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nuuge-log-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const formatTime = (ms: number) =>
    new Date(ms).toLocaleTimeString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-bold text-[var(--text-primary)] tracking-tight">
            Activity log
          </h2>
          <p className="text-sm text-[var(--text-muted)] mt-0.5">
            Last 3 days of dial steps, receipts, and loop events. PINs are always scrubbed.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-primary)] hover:bg-[var(--bg-muted)] transition-colors whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Export .txt
          </button>
          <button
            type="button"
            disabled={logs.length === 0}
            onClick={() => setConfirmClear(true)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--danger)] hover:bg-[var(--danger-tint)] disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            <Trash2 className="w-4 h-4" />
            Clear
          </button>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[var(--bg-muted)] self-start">
          {(['all', 'success', 'warn', 'error'] as const).map((lvl) => (
            <button
              key={lvl}
              type="button"
              onClick={() => setFilter(lvl)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg capitalize transition-colors whitespace-nowrap ${
                filter === lvl
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              {lvl}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-[var(--text-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter logs or Tix ID..."
            className="w-full pl-9 pr-4 py-2 text-sm rounded-xl bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-primary)] focus:outline-none focus:border-[var(--accent-primary)]"
          />
        </div>
      </div>

      {/* Entries */}
      <div className="bg-[var(--bg-surface)] border border-[var(--border-hairline)] rounded-2xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-14 px-6 text-center text-sm text-[var(--text-muted)]">
            {logs.length === 0
              ? 'Nothing logged in the last 3 days.'
              : 'No log entries match your current filter.'}
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]">
            {filtered.map((entry) => (
              <div key={entry.id} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                <div className="space-y-0.5 min-w-0">
                  <div className="flex items-center gap-2 text-xs font-mono-tabular">
                    <span className="text-[var(--text-muted)]">{formatTime(entry.at)}</span>
                    <span aria-hidden="true" className="text-[var(--border-hairline)]">·</span>
                    <span
                      className={
                        entry.level === 'error'
                          ? 'text-[var(--danger)] font-semibold'
                          : entry.level === 'warn'
                            ? 'text-[var(--warn)] font-semibold'
                            : entry.level === 'success'
                              ? 'text-[var(--accent-primary)] font-semibold'
                              : 'text-[var(--text-muted)]'
                      }
                    >
                      {entry.tag}
                    </span>
                  </div>
                  <p className="text-sm text-[var(--text-primary)] break-words">{entry.message}</p>
                </div>
                <span className="text-xs font-medium capitalize text-[var(--text-muted)] shrink-0">
                  {entry.level}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {confirmClear && (
        <ConfirmDialog
          title="Clear the activity log?"
          body="The last 3 days of dial steps and events will be deleted from this device."
          confirmLabel="Clear log"
          destructive
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => {
            onClearLogs();
            setConfirmClear(false);
          }}
        />
      )}
    </div>
  );
});
