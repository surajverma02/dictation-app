import fs from 'node:fs/promises';
import path from 'node:path';
import type { PaperBlock, PaperDocument, PaperPage } from '@dictation/shared';

const MAX_PAPER_BLOCKS = 120;
const MAX_PAPER_PAGES = 30;

function isValidBlock(b: unknown): b is PaperBlock {
  return (
    Boolean(b) &&
    typeof b === 'object' &&
    typeof (b as PaperBlock).id === 'string' &&
    ((b as PaperBlock).kind === 'text' ||
      (b as PaperBlock).kind === 'table' ||
      (b as PaperBlock).kind === 'diagram')
  );
}

function makeDefaultPage(): PaperPage {
  return {
    id: 'page-default',
    title: 'Page 1',
    blocks: [],
    updatedAtMs: Date.now(),
  };
}

/**
 * Persists the multi-page Paper Notebook locally in userData/paper-page.json.
 * Seamlessly migrates legacy single-page `{ blocks }` files into "Page 1".
 */
export class PaperStore {
  private readonly filePath: string;
  private doc: PaperDocument = {
    blocks: [],
    pages: [makeDefaultPage()],
    activePageId: 'page-default',
    updatedAtMs: 0,
  };
  private loaded = false;

  constructor(filePath: string) {
    this.filePath = path.resolve(filePath);
  }

  async init(): Promise<PaperDocument> {
    if (this.loaded) return this.get();
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PaperDocument>;

      if (parsed && Array.isArray(parsed.pages) && parsed.pages.length > 0) {
        const pages = parsed.pages
          .filter(
            (p): p is PaperPage =>
              Boolean(p) && typeof p === 'object' && typeof p.id === 'string'
          )
          .slice(0, MAX_PAPER_PAGES)
          .map((p, idx) => ({
            id: p.id,
            title:
              typeof p.title === 'string' && p.title.trim()
                ? p.title.trim().slice(0, 48)
                : `Page ${idx + 1}`,
            blocks: Array.isArray(p.blocks)
              ? p.blocks.filter(isValidBlock).slice(-MAX_PAPER_BLOCKS)
              : [],
            updatedAtMs: typeof p.updatedAtMs === 'number' ? p.updatedAtMs : Date.now(),
          }));

        if (pages.length > 0) {
          const activePageId = pages.some((p) => p.id === parsed.activePageId)
            ? (parsed.activePageId as string)
            : pages[0].id;
          const active = pages.find((p) => p.id === activePageId) ?? pages[0];
          this.doc = {
            pages,
            activePageId: active.id,
            blocks: [...active.blocks],
            updatedAtMs: typeof parsed.updatedAtMs === 'number' ? parsed.updatedAtMs : Date.now(),
          };
          this.loaded = true;
          return this.get();
        }
      }

      // Migrate legacy single-page `{ blocks: [...] }` file without losing user notes.
      if (parsed && Array.isArray(parsed.blocks)) {
        const migratedBlocks = parsed.blocks.filter(isValidBlock).slice(-MAX_PAPER_BLOCKS);
        const page: PaperPage = {
          id: 'page-default',
          title: 'Page 1',
          blocks: migratedBlocks,
          updatedAtMs: typeof parsed.updatedAtMs === 'number' ? parsed.updatedAtMs : Date.now(),
        };
        this.doc = {
          pages: [page],
          activePageId: page.id,
          blocks: [...migratedBlocks],
          updatedAtMs: page.updatedAtMs,
        };
      }
    } catch {
      const page = makeDefaultPage();
      this.doc = {
        pages: [page],
        activePageId: page.id,
        blocks: [],
        updatedAtMs: 0,
      };
    }
    this.loaded = true;
    return this.get();
  }

  get(): PaperDocument {
    const active =
      this.doc.pages.find((p) => p.id === this.doc.activePageId) ?? this.doc.pages[0];
    return {
      blocks: active ? [...active.blocks] : [],
      pages: this.doc.pages.map((p) => ({ ...p, blocks: [...p.blocks] })),
      activePageId: active?.id ?? 'page-default',
      updatedAtMs: this.doc.updatedAtMs,
    };
  }

  /** Saves blocks into the currently active page (legacy single-page compatibility). */
  async save(blocks: PaperBlock[]): Promise<PaperDocument> {
    await this.init();
    const trimmed = blocks.slice(-MAX_PAPER_BLOCKS);
    const now = Date.now();
    const pages = this.doc.pages.map((p) =>
      p.id === this.doc.activePageId ? { ...p, blocks: trimmed, updatedAtMs: now } : p
    );
    return this.saveNotebook({ pages, activePageId: this.doc.activePageId });
  }

  /** Saves all notebook pages & active page ID atomically. */
  async saveNotebook(payload: {
    pages: PaperPage[];
    activePageId: string;
  }): Promise<PaperDocument> {
    await this.init();
    const safePages = payload.pages
      .slice(0, MAX_PAPER_PAGES)
      .map((p, idx) => ({
        id: p.id,
        title: p.title.trim().slice(0, 48) || `Page ${idx + 1}`,
        blocks: p.blocks.slice(-MAX_PAPER_BLOCKS),
        updatedAtMs: p.updatedAtMs || Date.now(),
      }));

    if (safePages.length === 0) {
      safePages.push(makeDefaultPage());
    }

    const active =
      safePages.find((p) => p.id === payload.activePageId) ?? safePages[0];
    this.doc = {
      pages: safePages,
      activePageId: active.id,
      blocks: [...active.blocks],
      updatedAtMs: Date.now(),
    };

    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.writeFile(this.filePath, JSON.stringify(this.doc, null, 2), 'utf8');
    return this.get();
  }

  async clear(): Promise<PaperDocument> {
    return this.save([]);
  }
}
