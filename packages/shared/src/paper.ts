import type { DiagramData } from './diagram';
import type { TableData } from './table';

export type PaperBlock =
  | {
      id: string;
      kind: 'text';
      text: string;
      rawTranscript?: string;
      createdAtMs: number;
    }
  | {
      id: string;
      kind: 'table';
      table: TableData;
      rawTranscript?: string;
      createdAtMs: number;
    }
  | {
      id: string;
      kind: 'diagram';
      diagram: DiagramData;
      rawTranscript?: string;
      createdAtMs: number;
    };

export interface PaperPage {
  id: string;
  title: string;
  blocks: PaperBlock[];
  updatedAtMs: number;
}

export interface PaperDocument {
  /** Legacy flat list kept in sync with active page for backwards compatibility. */
  blocks: PaperBlock[];
  pages: PaperPage[];
  activePageId: string;
  updatedAtMs: number;
}

export function createDefaultPaperPage(title = 'Page 1'): PaperPage {
  return {
    id: `page-${Date.now()}`,
    title,
    blocks: [],
    updatedAtMs: Date.now(),
  };
}

export const EMPTY_PAPER_DOCUMENT: PaperDocument = {
  blocks: [],
  pages: [
    {
      id: 'page-default',
      title: 'Page 1',
      blocks: [],
      updatedAtMs: 0,
    },
  ],
  activePageId: 'page-default',
  updatedAtMs: 0,
};
