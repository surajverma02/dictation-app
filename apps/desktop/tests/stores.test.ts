import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { MAX_HISTORY_ITEMS } from '@dictation/shared';
import { HistoryStore } from '../src/main/history-store';
import { PaperStore } from '../src/main/paper-store';
import { SettingsStore, sanitizeSettings } from '../src/main/settings-store';
import {
  createUndoRedoState,
  pushSnapshot,
  redoSnapshot,
  undoSnapshot,
} from '../src/renderer/history-stack';

describe('SettingsStore & HistoryStore (Step 6)', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dictation-step6-test-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('persists settings updates and deduplicates personal dictionary terms', async () => {
    const file = path.join(tempDir, 'settings.json');
    const store = new SettingsStore(file);
    const initial = await store.init();
    assert.equal(initial.hotkey, 'RightCtrl');
    assert.equal(initial.hinglishScript, 'roman');

    await store.update({
      hotkey: 'F8',
      language: 'hinglish',
      hinglishScript: 'devanagari',
      personalDictionary: ['Suraj', 'suraj', '  Antigravity  ', ''],
      alwaysShowWidget: true,
    });

    const reopened = new SettingsStore(file);
    const loaded = await reopened.init();
    assert.equal(loaded.hotkey, 'F8');
    assert.equal(loaded.language, 'hinglish');
    assert.equal(loaded.hinglishScript, 'devanagari');
    assert.deepEqual(loaded.personalDictionary, ['Suraj', 'Antigravity']);
    assert.equal(loaded.alwaysShowWidget, true);
  });

  it('sanitizes corrupt settings values safely back to defaults', () => {
    const clean = sanitizeSettings({
      hotkey: 'InvalidKey',
      language: 'klingon',
      hinglishScript: 'emoji',
      autoPaste: 'yes',
      theme: 'neon',
    });
    assert.equal(clean.hotkey, 'RightCtrl');
    assert.equal(clean.language, 'auto');
    assert.equal(clean.hinglishScript, 'roman');
    assert.equal(clean.autoPaste, true);
    assert.equal(clean.theme, 'day');

    const night = sanitizeSettings({ theme: 'night' });
    assert.equal(night.theme, 'night');
  });

  it('supports undo and redo snapshots cleanly', () => {
    let s = createUndoRedoState(['Page 1']);
    s = pushSnapshot(s, ['Page 1', 'Draft']);
    s = pushSnapshot(s, ['Page 1', 'Draft', 'Ship']);
    assert.deepEqual(s.present, ['Page 1', 'Draft', 'Ship']);

    s = undoSnapshot(s);
    assert.deepEqual(s.present, ['Page 1', 'Draft']);
    assert.equal(s.future.length, 1);

    s = redoSnapshot(s);
    assert.deepEqual(s.present, ['Page 1', 'Draft', 'Ship']);

    s = undoSnapshot(s);
    s = pushSnapshot(s, ['Page 1', 'Revised']);
    assert.equal(s.future.length, 0);
  });

  it('stores history newest-first, caps at 100 items, deletes, and clears', async () => {
    const file = path.join(tempDir, 'history.json');
    const store = new HistoryStore(file);

    for (let i = 1; i <= MAX_HISTORY_ITEMS + 5; i += 1) {
      await store.add({
        type: 'text',
        content: `Entry ${i}`,
        rawTranscript: `um entry ${i}`,
        durationMs: 2000,
        cleanupStatus: 'ok',
        totalMs: 1200,
      });
    }

    const list = await store.list();
    assert.equal(list.length, MAX_HISTORY_ITEMS);
    assert.equal(list[0].content, `Entry ${MAX_HISTORY_ITEMS + 5}`);

    const deleted = await store.delete(list[0].id);
    assert.equal(deleted, true);
    assert.equal((await store.list()).length, MAX_HISTORY_ITEMS - 1);

    const reopened = new HistoryStore(file);
    assert.equal((await reopened.list()).length, MAX_HISTORY_ITEMS - 1);

    const cleared = await reopened.clear();
    assert.equal(cleared, MAX_HISTORY_ITEMS - 1);
    assert.equal((await reopened.list()).length, 0);
  });

  it('persists multi-page notebooks and migrates legacy single-page files cleanly', async () => {
    const file = path.join(tempDir, 'paper-page.json');

    // Legacy single-page JSON format
    await fs.writeFile(
      file,
      JSON.stringify({
        blocks: [{ id: 'old1', kind: 'text', text: 'Migrated plan.', createdAtMs: 1 }],
        updatedAtMs: 100,
      }),
      'utf8'
    );

    const store = new PaperStore(file);
    const migrated = await store.init();
    assert.equal(migrated.pages.length, 1);
    assert.equal(migrated.pages[0].title, 'Page 1');
    assert.equal(migrated.blocks[0].kind, 'text');

    await store.saveNotebook({
      pages: [
        migrated.pages[0],
        {
          id: 'page-2',
          title: 'Launch Week',
          blocks: [
            {
              id: 'tbl1',
              kind: 'table',
              table: { title: 'Launch Week', headers: ['Day', 'Task'], rows: [['Mon', 'Demo']] },
              createdAtMs: 2,
            },
          ],
          updatedAtMs: 200,
        },
      ],
      activePageId: 'page-2',
    });

    const reopened = new PaperStore(file);
    const loaded = await reopened.init();
    assert.equal(loaded.pages.length, 2);
    assert.equal(loaded.activePageId, 'page-2');
    assert.equal(loaded.pages[1].title, 'Launch Week');
    assert.equal(loaded.blocks[0].kind, 'table');

    const cleared = await reopened.clear();
    assert.equal(cleared.blocks.length, 0);
    assert.equal(cleared.pages.length, 2);
  });
});
