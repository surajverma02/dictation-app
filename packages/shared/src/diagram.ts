export type DiagramNodeKind = 'start' | 'step' | 'end';

export interface DiagramNode {
  id: string;
  label: string;
  kind: DiagramNodeKind;
}

export interface DiagramEdge {
  from: string;
  to: string;
  label?: string;
}

export interface DiagramData {
  title: string;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
}

function escapeMermaidLabel(label: string): string {
  return label
    .replace(/\r?\n/g, ' ')
    .replace(/"/g, "'")
    .replace(/[[\]{}()]/g, '')
    .trim();
}

function safeMermaidId(rawId: string, index: number): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_]/g, '_');
  if (!cleaned || /^[0-9]/.test(cleaned)) {
    return `n${index + 1}`;
  }
  return cleaned;
}

/**
 * Generates left-to-right Mermaid code from the exact same structured
 * DiagramData rendered on the paper page.
 * Ovals (stadium shapes) mark start/end; boxes mark steps in between.
 */
export function diagramToMermaid(diagram: DiagramData): string {
  const idMap = new Map<string, string>();
  diagram.nodes.forEach((node, idx) => {
    idMap.set(node.id, safeMermaidId(node.id, idx));
  });

  const lines: string[] = ['flowchart LR'];
  for (const node of diagram.nodes) {
    const mid = idMap.get(node.id) ?? 'n';
    const text = escapeMermaidLabel(node.label) || 'Step';
    if (node.kind === 'start' || node.kind === 'end') {
      lines.push(`  ${mid}(["${text}"])`);
    } else {
      lines.push(`  ${mid}["${text}"]`);
    }
  }

  for (const edge of diagram.edges) {
    const from = idMap.get(edge.from);
    const to = idMap.get(edge.to);
    if (!from || !to) continue;
    const edgeLabel = edge.label ? escapeMermaidLabel(edge.label) : '';
    if (edgeLabel) {
      lines.push(`  ${from} -->|"${edgeLabel}"| ${to}`);
    } else {
      lines.push(`  ${from} --> ${to}`);
    }
  }

  return lines.join('\n');
}

/**
 * Plain numbered list fallback (used if diagram rendering ever fails).
 */
export function diagramToListText(diagram: DiagramData): string {
  const header = diagram.title.trim() ? `${diagram.title.trim()}\n\n` : '';
  const items = diagram.nodes.map((n, i) => `${i + 1}. ${n.label}`);
  return `${header}${items.join('\n')}`;
}

/**
 * Rebuilds a clean sequential left-to-right diagram after adding/removing nodes
 * in the Paper Page editor (first = oval start, last = oval end, middle = boxes).
 */
export function normalizeLinearDiagram(title: string, labels: string[]): DiagramData {
  const nodes: DiagramNode[] = labels.map((label, idx) => ({
    id: `n${idx + 1}`,
    label,
    kind:
      idx === 0
        ? 'start'
        : idx === labels.length - 1
          ? 'end'
          : 'step',
  }));
  const edges: DiagramEdge[] = [];
  for (let i = 0; i < nodes.length - 1; i += 1) {
    edges.push({ from: nodes[i].id, to: nodes[i + 1].id });
  }
  return { title, nodes, edges };
}
