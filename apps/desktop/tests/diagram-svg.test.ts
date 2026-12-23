import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizeLinearDiagram } from '@dictation/shared';
import { layoutFlowDiagram, renderFlowDiagramSvg } from '../src/renderer/diagram-svg';
import { buildPaperPdfHtml, paperBlocksToMarkdown } from '../src/renderer/paper-export';

describe('Hand-drawn monochrome SVG flow diagram renderer', () => {
  it('renders left-to-right monochrome ink SVG with escaped text and staggered reveal delays', () => {
    const diagram = normalizeLinearDiagram('Launch <Week>', [
      'Idea',
      'Draft & Edit',
      'Review',
      'Ship',
    ]);
    const layout = layoutFlowDiagram(diagram);
    assert.equal(layout.shapes.length, 4);
    assert.equal(layout.edges.length, 3);
    assert.ok(layout.shapes[0].delaySec < layout.shapes[3].delaySec);
    assert.ok(layout.edges[0].delaySec > layout.shapes[0].delaySec);

    const rendered = renderFlowDiagramSvg(diagram);
    assert.ok(rendered.width > rendered.height);
    assert.ok(rendered.svg.startsWith('<svg '));
    assert.ok(rendered.svg.includes('LAUNCH &lt;WEEK&gt;'));
    assert.ok(rendered.svg.includes('Draft &amp; Edit'));
    assert.ok(rendered.svg.includes('#2f2a24'));
    assert.ok(rendered.svg.includes('#eae2d0'));
  });

  it('throws cleanly when given zero nodes so UI triggers list fallback', () => {
    assert.throws(
      () => renderFlowDiagramSvg({ title: 'Empty', nodes: [], edges: [] }),
      /no nodes/i
    );
  });

  it('builds safe parchment PDF HTML and Markdown exports for mixed paper blocks', () => {
    const blocks = [
      { id: 't1', kind: 'text' as const, text: 'The launch moves to Friday.', createdAtMs: 1 },
      {
        id: 'tbl1',
        kind: 'table' as const,
        table: { title: 'Launch <Week>', headers: ['Day', 'Task'], rows: [['Mon', 'Demo']] },
        createdAtMs: 2,
      },
      {
        id: 'd1',
        kind: 'diagram' as const,
        diagram: normalizeLinearDiagram('Flow', ['Idea', 'Ship']),
        createdAtMs: 3,
      },
    ];

    const md = paperBlocksToMarkdown(blocks);
    assert.ok(md.includes('The launch moves to Friday.'));
    assert.ok(md.includes('| Day | Task |'));
    assert.ok(md.includes('flowchart LR'));

    const html = buildPaperPdfHtml(blocks);
    assert.ok(html.includes('margin: 0;'));
    assert.ok(html.includes('class="paper-bg"'));
    assert.ok(html.includes('#eae2d0'));
    assert.ok(html.includes('LAUNCH &lt;WEEK&gt;'));
    assert.ok(html.includes('<svg '));
    assert.ok(html.includes('margin-rule'));
  });
});
