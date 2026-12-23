import { diagramToMermaid, tableToMarkdown, type PaperBlock } from '@dictation/shared';
import { renderFlowDiagramSvg } from './diagram-svg';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function paperBlocksToMarkdown(blocks: PaperBlock[]): string {
  return blocks
    .map((block) => {
      if (block.kind === 'text') return block.text.trim();
      if (block.kind === 'table') return tableToMarkdown(block.table);
      return `### ${block.diagram.title}\n\n\`\`\`mermaid\n${diagramToMermaid(block.diagram)}\n\`\`\``;
    })
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Generates a self-contained vintage parchment HTML document for Electron printToPDF,
 * matching the live Paper Page aesthetic (typewriter font, margin rule, open-sided
 * ruled tables, and vector monochrome SVG flow diagrams).
 */
export function buildPaperPdfHtml(blocks: PaperBlock[]): string {
  const parts: string[] = [];

  for (const block of blocks) {
    if (block.kind === 'text') {
      const trimmed = block.text.trim();
      if (!trimmed) continue;
      parts.push(`<p class="text-block">${escapeHtml(trimmed).replace(/\r?\n/g, '<br />')}</p>`);
      continue;
    }

    if (block.kind === 'table') {
      const t = block.table;
      const titleHtml = t.title.trim()
        ? `<div class="title-wrap"><h2>${escapeHtml(t.title.trim().toUpperCase())}</h2><div class="dash-rule"></div></div>`
        : '';
      const ths = t.headers.map((h) => `<th>${escapeHtml(h.toUpperCase())}</th>`).join('');
      const trs = t.rows
        .map(
          (row) =>
            `<tr>${t.headers
              .map((_, i) => `<td>${escapeHtml(row[i] ?? '')}</td>`)
              .join('')}</tr>`
        )
        .join('');
      parts.push(
        `<section class="block">${titleHtml}<table class="ink-table"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></section>`
      );
      continue;
    }

    if (block.kind === 'diagram') {
      try {
        const rendered = renderFlowDiagramSvg({
          ...block.diagram,
          // Title is rendered in HTML above the diagram for crisp uniform spacing.
          title: '',
        });
        const titleHtml = block.diagram.title.trim()
          ? `<div class="title-wrap"><h2>${escapeHtml(block.diagram.title.trim().toUpperCase())}</h2><div class="dash-rule"></div></div>`
          : '';
        parts.push(
          `<section class="block">${titleHtml}<div class="diagram-wrap">${rendered.svg}</div></section>`
        );
      } catch {
        const fallback = block.diagram.nodes
          .map((n, i) => `${i + 1}. ${escapeHtml(n.label)}`)
          .join('<br />');
        parts.push(`<section class="block"><p class="text-block">${fallback}</p></section>`);
      }
    }
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>Paper Dictation Export</title>
<style>
  @page {
    size: A4;
    margin: 0;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    min-height: 100%;
    background: #eae2d0;
    color: #2f2a24;
    font-family: 'Courier New', Courier, monospace;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .paper-bg {
    position: fixed;
    top: 0;
    left: 0;
    right: 0;
    bottom: 0;
    background-color: #eae2d0;
    background-image:
      radial-gradient(rgba(55, 45, 32, 0.12) 0.7px, transparent 0.9px),
      radial-gradient(rgba(82, 68, 50, 0.07) 0.6px, transparent 0.8px);
    background-size: 97px 83px, 149px 131px;
    background-position: 0 0, 41px 29px;
    z-index: 0;
  }
  .margin-rule {
    position: fixed;
    top: 0;
    bottom: 0;
    left: 14mm;
    width: 1px;
    background: rgba(178, 92, 82, 0.34);
    z-index: 1;
  }
  .page {
    position: relative;
    z-index: 2;
    padding: 20mm 18mm 20mm 24mm;
  }
  .text-block {
    margin: 0 0 18px;
    font-size: 13pt;
    line-height: 1.55;
    white-space: pre-wrap;
  }
  .block {
    margin: 22px 0;
    break-inside: avoid;
  }
  .title-wrap {
    text-align: center;
    margin-bottom: 12px;
  }
  h2 {
    margin: 0;
    font-size: 18pt;
    font-weight: 700;
    letter-spacing: 0.14em;
    color: #2f2a24;
  }
  .dash-rule {
    width: 120px;
    margin: 6px auto 0;
    border-top: 1.2px dashed rgba(68, 60, 50, 0.65);
  }
  .ink-table {
    width: 100%;
    border-collapse: collapse;
  }
  .ink-table th,
  .ink-table td {
    border-top: 1px solid rgba(74, 68, 60, 0.4);
    border-bottom: 1px solid rgba(74, 68, 60, 0.4);
    border-left: 1px solid rgba(74, 68, 60, 0.4);
    padding: 8px 10px;
    text-align: left;
    font-size: 11pt;
  }
  .ink-table thead th {
    border-top: 1.4px solid #3c362e;
    border-bottom: 1px solid rgba(60, 54, 46, 0.55);
    font-size: 9.5pt;
    letter-spacing: 0.08em;
    color: #5f584e;
  }
  .ink-table th:first-child,
  .ink-table td:first-child {
    border-left: none;
  }
  .diagram-wrap {
    text-align: center;
  }
  .diagram-wrap svg {
    max-width: 100%;
    height: auto;
  }
</style>
</head>
<body>
  <div class="paper-bg"></div>
  <div class="margin-rule"></div>
  <main class="page">${parts.join('\n')}</main>
</body>
</html>`;
}
