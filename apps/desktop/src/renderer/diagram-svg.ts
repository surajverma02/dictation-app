import type { DiagramData, DiagramNode } from '@dictation/shared';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Deterministic small wobble so hand-drawn ink never jitters across re-renders. */
function wobble(seed: number, amplitude = 1.25): number {
  const x = Math.sin(seed * 12.9898) * 43758.5453;
  return (x - Math.floor(x) - 0.5) * 2 * amplitude;
}

function wrapLabel(label: string, maxChars = 14): string[] {
  const words = label.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return ['Step'];
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word;
    } else if (`${current} ${word}`.length <= maxChars) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  if (lines.length <= 2) return lines;
  return [lines[0], `${lines.slice(1).join(' ').slice(0, maxChars - 1)}…`];
}

function handDrawnRectPath(
  x: number,
  y: number,
  w: number,
  h: number,
  seed: number
): string {
  const w1 = wobble(seed + 1, 1.1);
  const w2 = wobble(seed + 2, 1.1);
  const w3 = wobble(seed + 3, 1.1);
  const w4 = wobble(seed + 4, 1.1);
  const mx = x + w / 2;
  const my = y + h / 2;
  return [
    `M ${(x + w1).toFixed(1)} ${(y + w2).toFixed(1)}`,
    `Q ${mx.toFixed(1)} ${(y + w3).toFixed(1)} ${(x + w + w4).toFixed(1)} ${(y - w1).toFixed(1)}`,
    `Q ${(x + w + w2).toFixed(1)} ${my.toFixed(1)} ${(x + w - w3).toFixed(1)} ${(y + h + w4).toFixed(1)}`,
    `Q ${mx.toFixed(1)} ${(y + h - w1).toFixed(1)} ${(x + w2).toFixed(1)} ${(y + h + w3).toFixed(1)}`,
    `Q ${(x - w4).toFixed(1)} ${my.toFixed(1)} ${(x + w1).toFixed(1)} ${(y + w2).toFixed(1)}`,
    'Z',
  ].join(' ');
}

function handDrawnOvalPath(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  seed: number
): string {
  const segments = 20;
  const pts: Array<{ x: number; y: number }> = [];
  for (let i = 0; i < segments; i += 1) {
    const angle = (i / segments) * Math.PI * 2;
    const dr = wobble(seed * 10 + i, 1.1);
    pts.push({
      x: cx + Math.cos(angle) * (rx + dr),
      y: cy + Math.sin(angle) * (ry + dr * 0.65),
    });
  }
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < segments; i += 1) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % segments];
    const midX = (p1.x + p2.x) / 2;
    const midY = (p1.y + p2.y) / 2;
    d += ` Q ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} ${midX.toFixed(1)} ${midY.toFixed(1)}`;
  }
  return `${d} Z`;
}

export interface DiagramShapeLayout {
  id: string;
  node: DiagramNode;
  idx: number;
  cx: number;
  cy: number;
  w: number;
  h: number;
  lines: string[];
  outlinePath: string;
  ghostPath: string;
  /** Stagger delay in seconds for the ink-draw reveal. */
  delaySec: number;
}

export interface DiagramEdgeLayout {
  key: string;
  shaftPath: string;
  headPath: string;
  dashed: boolean;
  label?: string;
  labelX: number;
  labelY: number;
  delaySec: number;
}

export interface DiagramLayout {
  width: number;
  height: number;
  shapes: DiagramShapeLayout[];
  edges: DiagramEdgeLayout[];
}

export function layoutFlowDiagram(diagram: DiagramData): DiagramLayout {
  if (!diagram.nodes || diagram.nodes.length === 0) {
    throw new Error('Diagram has no nodes to render.');
  }

  const gapX = 48;
  const padX = 16;
  const padTop = 18;
  const padBottom = 34;
  const nodeHeight = 58;
  const nodeY = padTop;

  const byId = new Map<
    string,
    { node: DiagramNode; idx: number; x: number; y: number; w: number; h: number; lines: string[] }
  >();

  let cursorX = padX;
  diagram.nodes.forEach((node, idx) => {
    const lines = wrapLabel(node.label);
    const maxLineLen = Math.max(...lines.map((l) => l.length));
    const isTerminal = node.kind === 'start' || node.kind === 'end';
    const w = Math.max(isTerminal ? 116 : 112, Math.min(188, maxLineLen * 9 + 40));
    byId.set(node.id, { node, idx, x: cursorX, y: nodeY, w, h: nodeHeight, lines });
    cursorX += w + gapX;
  });

  const width = Math.max(360, cursorX - gapX + padX);
  const height = nodeY + nodeHeight + padBottom;

  const shapes: DiagramShapeLayout[] = [];
  for (const item of byId.values()) {
    const cx = item.x + item.w / 2;
    const cy = item.y + item.h / 2;
    const isTerminal = item.node.kind === 'start' || item.node.kind === 'end';
    const outlinePath = isTerminal
      ? handDrawnOvalPath(cx, cy, item.w / 2, item.h / 2, item.idx + 1)
      : handDrawnRectPath(item.x, item.y, item.w, item.h, item.idx + 5);
    const ghostPath = isTerminal
      ? handDrawnOvalPath(cx, cy, item.w / 2 - 0.7, item.h / 2 - 0.7, item.idx + 33)
      : handDrawnRectPath(item.x + 0.8, item.y + 0.8, item.w - 1.6, item.h - 1.6, item.idx + 41);

    shapes.push({
      id: item.node.id,
      node: item.node,
      idx: item.idx,
      cx,
      cy,
      w: item.w,
      h: item.h,
      lines: item.lines,
      outlinePath,
      ghostPath,
      delaySec: item.idx * 0.24,
    });
  }

  const edges: DiagramEdgeLayout[] = [];
  diagram.edges.forEach((edge, idx) => {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) return;

    const isForwardAdjacent = to.idx === from.idx + 1;
    if (isForwardAdjacent) {
      const x1 = from.x + from.w + 3;
      const y1 = from.y + from.h / 2 + wobble(idx + 11, 0.9);
      const x2 = to.x - 5;
      const y2 = to.y + to.h / 2 + wobble(idx + 17, 0.9);
      const cx = (x1 + x2) / 2;
      const cy = (y1 + y2) / 2 - 6 + wobble(idx + 23, 2);
      edges.push({
        key: `${edge.from}-${edge.to}-${idx}`,
        shaftPath: `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`,
        headPath: `M ${(x2 - 8).toFixed(1)} ${(y2 - 4.5).toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)} L ${(x2 - 8).toFixed(1)} ${(y2 + 4.5).toFixed(1)}`,
        dashed: false,
        label: edge.label,
        labelX: cx,
        labelY: Math.min(y1, y2) - 10,
        delaySec: from.idx * 0.24 + 0.14,
      });
    } else {
      const x1 = from.x + from.w / 2;
      const y1 = from.y + from.h + 3;
      const x2 = to.x + to.w / 2;
      const y2 = to.y + to.h + 5;
      const arcY = nodeY + nodeHeight + 24 + (idx % 2) * 8;
      edges.push({
        key: `${edge.from}-${edge.to}-${idx}`,
        shaftPath: `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${((x1 + x2) / 2).toFixed(1)} ${arcY.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`,
        headPath: `M ${(x2 - 4).toFixed(1)} ${(y2 + 7).toFixed(1)} L ${x2.toFixed(1)} ${y2.toFixed(1)} L ${(x2 + 4).toFixed(1)} ${(y2 + 7).toFixed(1)}`,
        dashed: true,
        label: edge.label,
        labelX: (x1 + x2) / 2,
        labelY: arcY - 6,
        delaySec: Math.max(from.idx, to.idx) * 0.2 + 0.18,
      });
    }
  });

  return { width, height, shapes, edges };
}

export interface RenderedDiagram {
  svg: string;
  width: number;
  height: number;
}

/**
 * Generates a static monochrome ink SVG on warm parchment paper for PNG export
 * and pasting into Microsoft Word / rich editors.
 */
export function renderFlowDiagramSvg(diagram: DiagramData): RenderedDiagram {
  const layout = layoutFlowDiagram(diagram);
  const hasTitle = diagram.title.trim().length > 0;
  const titleOffsetY = hasTitle ? 54 : 0;
  const width = Math.max(400, layout.width + 24);
  const height = layout.height + titleOffsetY + 14;
  const offsetX = Math.round((width - layout.width) / 2);

  const titleSvg = hasTitle
    ? `<text x="${width / 2}" y="36" text-anchor="middle" font-family="Courier New, monospace" font-size="20" font-weight="700" letter-spacing="2" fill="#2f2a24">${escapeXml(diagram.title.trim().toUpperCase())}</text>
       <line x1="${width / 2 - 58}" y1="45" x2="${width / 2 + 58}" y2="45" stroke="#5a5349" stroke-width="1.2" stroke-dasharray="6 4" />`
    : '';

  const edgesSvg = layout.edges.map((e) => {
    const dash = e.dashed ? ' stroke-dasharray="4 3"' : '';
    const labelSvg = e.label
      ? `<text x="${e.labelX.toFixed(1)}" y="${e.labelY.toFixed(1)}" text-anchor="middle" font-family="Courier New, monospace" font-size="11" fill="#4f4940">${escapeXml(e.label)}</text>`
      : '';
    return `<path d="${e.shaftPath}" fill="none" stroke="#2f2a24" stroke-width="1.35" stroke-linecap="round"${dash} />
            <path d="${e.headPath}" fill="none" stroke="#2f2a24" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" />${labelSvg}`;
  });

  const nodesSvg = layout.shapes.map((s) => {
    const lineHeight = 16;
    const startY = s.cy - ((s.lines.length - 1) * lineHeight) / 2 + 5;
    const texts = s.lines
      .map(
        (line, i) =>
          `<text x="${s.cx.toFixed(1)}" y="${(startY + i * lineHeight).toFixed(1)}" text-anchor="middle" font-family="Courier New, monospace" font-size="13.5" fill="#2b2620">${escapeXml(line)}</text>`
      )
      .join('');
    return `<path d="${s.outlinePath}" fill="none" stroke="#2f2a24" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round" />
            <path d="${s.ghostPath}" fill="none" stroke="#2f2a24" stroke-width="0.6" opacity="0.35" />${texts}`;
  });

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect x="0" y="0" width="${width}" height="${height}" fill="#eae2d0" />`,
    titleSvg,
    `<g transform="translate(${offsetX}, ${titleOffsetY})">`,
    ...edgesSvg,
    ...nodesSvg,
    `</g>`,
    `</svg>`,
  ].join('\n');

  return { svg, width, height };
}

export async function renderDiagramToPngBytes(
  rendered: RenderedDiagram,
  scale = 2
): Promise<Uint8Array> {
  const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(rendered.svg)}`;
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Failed to rasterize SVG diagram.'));
    el.src = dataUrl;
  });

  const canvas = document.createElement('canvas');
  canvas.width = Math.round(rendered.width * scale);
  canvas.height = Math.round(rendered.height * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable.');
  ctx.fillStyle = '#eae2d0';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error('Failed to encode PNG blob.'));
    }, 'image/png');
  });

  return new Uint8Array(await blob.arrayBuffer());
}
