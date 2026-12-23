import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { MAX_HISTORY_ITEMS, type HistoryItem } from '@dictation/shared';

export type NewHistoryEntry = Omit<HistoryItem, 'id' | 'createdAtMs'> & {
  createdAtMs?: number;
};

/**
 * Persists recent dictations locally in userData/history.json (never uploaded).
 * Caps storage at MAX_HISTORY_ITEMS (100) newest entries.
 */
export class HistoryStore {
  private readonly filePath: string;
  private items: HistoryItem[] = [];
  private loaded = false;

  constructor(filePath: string) {
    this.filePath = path.resolve(filePath);
  }

  async init(): Promise<void> {
    if (this.loaded) return;
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        this.items = parsed
          .filter(
            (x): x is HistoryItem =>
              Boolean(x) &&
              typeof x === 'object' &&
              typeof (x as HistoryItem).id === 'string' &&
              typeof (x as HistoryItem).content === 'string'
          )
          .slice(0, MAX_HISTORY_ITEMS);
      }
    } catch {
      this.items = [];
    }
    this.loaded = true;
  }

  async list(): Promise<HistoryItem[]> {
    await this.init();
    return [...this.items];
  }

  async add(entry: NewHistoryEntry): Promise<HistoryItem> {
    await this.init();
    const item: HistoryItem = {
      id: `h-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      createdAtMs: entry.createdAtMs ?? Date.now(),
      type: entry.type,
      content: entry.content,
      rawTranscript: entry.rawTranscript,
      table: entry.table,
      diagram: entry.diagram,
      durationMs: Math.max(0, Math.round(entry.durationMs)),
      cleanupStatus: entry.cleanupStatus,
      totalMs: entry.totalMs,
    };

    this.items.unshift(item);
    if (this.items.length > MAX_HISTORY_ITEMS) {
      this.items.length = MAX_HISTORY_ITEMS;
    }
    await this.persist();
    return item;
  }

  async delete(id: string): Promise<boolean> {
    await this.init();
    const before = this.items.length;
    this.items = this.items.filter((item) => item.id !== id);
    if (this.items.length === before) return false;
    await this.persist();
    return true;
  }

  async clear(): Promise<number> {
    await this.init();
    const count = this.items.length;
    this.items = [];
    await this.persist();
    return count;
  }

  private async persist(): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    await fs.writeFile(this.filePath, JSON.stringify(this.items, null, 2), 'utf8');
  }
}
