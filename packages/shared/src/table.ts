export interface TableData {
  title: string;
  headers: string[];
  rows: string[][];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeMarkdownCell(text: string): string {
  return text.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').trim();
}

function escapeCsvCell(text: string): string {
  const needsQuotes = /[",\r\n]/.test(text);
  const escaped = text.replace(/"/g, '""');
  return needsQuotes ? `"${escaped}"` : escaped;
}

/**
 * Converts structured table data to clean GitHub-Flavored Markdown
 * for plain-text apps like Notepad, VS Code, and plain Chrome textareas.
 */
export function tableToMarkdown(table: TableData): string {
  const colCount = table.headers.length;
  if (colCount === 0) return table.title;

  const headerLine = `| ${table.headers.map(escapeMarkdownCell).join(' | ')} |`;
  const sepLine = `| ${table.headers.map(() => '---').join(' | ')} |`;
  const rowLines = table.rows.map((row) => {
    const normalized = Array.from({ length: colCount }, (_, idx) =>
      escapeMarkdownCell(row[idx] ?? '')
    );
    return `| ${normalized.join(' | ')} |`;
  });

  const body = [headerLine, sepLine, ...rowLines].join('\n');
  return table.title.trim() ? `${table.title.trim()}\n\n${body}` : body;
}

/**
 * Converts structured table data to inline-styled HTML so Word, Gmail,
 * Google Docs, and Notion paste it as a real formatted table.
 */
export function tableToHtml(table: TableData): string {
  const colCount = table.headers.length;
  if (colCount === 0) return `<p>${escapeHtml(table.title)}</p>`;

  const titleHtml = table.title.trim()
    ? `<p style="font-family:Georgia,serif;font-size:13pt;font-weight:bold;margin:0 0 8px 0;">${escapeHtml(table.title.trim())}</p>`
    : '';

  const thCells = table.headers
    .map(
      (h) =>
        `<th style="border:1px solid #3b352c;padding:6px 10px;background-color:#f2ebdc;font-weight:bold;text-align:left;">${escapeHtml(h)}</th>`
    )
    .join('');

  const bodyRows = table.rows
    .map((row) => {
      const tds = Array.from({ length: colCount }, (_, idx) => {
        const cell = row[idx] ?? '';
        return `<td style="border:1px solid #6b6355;padding:6px 10px;text-align:left;">${escapeHtml(cell)}</td>`;
      }).join('');
      return `<tr>${tds}</tr>`;
    })
    .join('');

  return `${titleHtml}<table style="border-collapse:collapse;font-family:Calibri,Arial,sans-serif;font-size:11pt;color:#22201c;"><thead><tr>${thCells}</tr></thead><tbody>${bodyRows}</tbody></table>`;
}

export function tableToCsv(table: TableData): string {
  const colCount = table.headers.length;
  const headerLine = table.headers.map(escapeCsvCell).join(',');
  const rowLines = table.rows.map((row) =>
    Array.from({ length: colCount }, (_, idx) => escapeCsvCell(row[idx] ?? '')).join(',')
  );
  return [headerLine, ...rowLines].join('\r\n');
}

export function tableToPlainSummary(table: TableData): string {
  return tableToMarkdown(table);
}
