import { useState } from 'react';
import { tableToMarkdown, type TableData } from '@dictation/shared';

export interface TablePaperPageProps {
  table: TableData;
  rawTranscript?: string;
  recordingId?: string | null;
  animateIn?: boolean;
  onChange: (next: TableData) => void;
  onPaste: () => Promise<void>;
  onRetry?: () => Promise<void>;
  onRemove: () => Promise<void>;
}

export function TablePaperPage({
  table,
  rawTranscript,
  recordingId,
  animateIn = false,
  onChange,
  onPaste,
  onRetry,
  onRemove,
}: TablePaperPageProps) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const flash = (msg: string) => {
    setFeedback(msg);
    window.setTimeout(() => setFeedback((prev) => (prev === msg ? null : prev)), 1500);
  };

  const updateHeader = (colIdx: number, value: string) => {
    onChange({
      ...table,
      headers: table.headers.map((h, i) => (i === colIdx ? value : h)),
    });
  };

  const updateCell = (rowIdx: number, colIdx: number, value: string) => {
    onChange({
      ...table,
      rows: table.rows.map((row, r) =>
        r === rowIdx ? row.map((cell, c) => (c === colIdx ? value : cell)) : row
      ),
    });
  };

  const addRow = () => {
    const empty = Array.from({ length: table.headers.length }, () => '');
    onChange({ ...table, rows: [...table.rows, empty] });
  };

  const removeRow = (rowIdx: number) => {
    if (table.rows.length <= 1) return;
    onChange({ ...table, rows: table.rows.filter((_, idx) => idx !== rowIdx) });
  };

  const handlePaste = async () => {
    setBusy(true);
    try {
      await onPaste();
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className={`paper-block ink-table-block ${animateIn ? 'ink-reveal' : ''}`}>
      <div className="block-title-wrap">
        <input
          type="text"
          className="paper-section-title"
          value={table.title}
          onChange={(e) => onChange({ ...table, title: e.target.value })}
          placeholder="UNTITLED TABLE"
          aria-label="Table title"
        />
        <div className="title-dash-rule" aria-hidden="true" />
      </div>

      <div className="ink-table-scroll">
        <table className="ink-table">
          <thead>
            <tr>
              {table.headers.map((header, colIdx) => (
                <th key={colIdx}>
                  <input
                    type="text"
                    className="ink-cell-input ink-header-input"
                    value={header}
                    onChange={(e) => updateHeader(colIdx, e.target.value)}
                    aria-label={`Column ${colIdx + 1} header`}
                  />
                </th>
              ))}
              <th className="ink-row-action-col" aria-label="Row actions" />
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, rowIdx) => (
              <tr key={rowIdx}>
                {table.headers.map((_, colIdx) => (
                  <td key={colIdx}>
                    <input
                      type="text"
                      className="ink-cell-input"
                      value={row[colIdx] ?? ''}
                      onChange={(e) => updateCell(rowIdx, colIdx, e.target.value)}
                      aria-label={`Row ${rowIdx + 1} column ${colIdx + 1}`}
                    />
                  </td>
                ))}
                <td className="ink-row-action-col">
                  <button
                    type="button"
                    className="ink-row-del"
                    disabled={table.rows.length <= 1}
                    onClick={() => removeRow(rowIdx)}
                    title="Remove row"
                  >
                    ×
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="block-hover-bar" role="toolbar" aria-label="Table actions">
        <button
          type="button"
          className="ink-action ink-action-strong"
          disabled={busy}
          onClick={() => void handlePaste()}
        >
          Paste
        </button>
        <button
          type="button"
          className="ink-action"
          onClick={() => {
            void window.dictationAPI?.copyTable(table);
            flash('Copied');
          }}
        >
          Copy table
        </button>
        <button
          type="button"
          className="ink-action"
          onClick={() => {
            void window.dictationAPI?.copyText(tableToMarkdown(table));
            flash('Copied MD');
          }}
        >
          MD
        </button>
        <button
          type="button"
          className="ink-action"
          onClick={() => {
            void window.dictationAPI?.exportTableCsv(table).then((r) => {
              if (r.saved) flash('Saved CSV');
            });
          }}
        >
          CSV
        </button>
        <button type="button" className="ink-action" onClick={addRow}>
          + Row
        </button>
        {recordingId && onRetry && (
          <button type="button" className="ink-action" onClick={() => void onRetry()}>
            Retry
          </button>
        )}
        <button
          type="button"
          className="ink-action ink-action-muted"
          title={rawTranscript ? `Source: ${rawTranscript}` : 'Remove table'}
          onClick={() => void onRemove()}
        >
          Remove
        </button>
        {feedback && <span className="ink-feedback">{feedback}</span>}
      </div>
    </article>
  );
}
