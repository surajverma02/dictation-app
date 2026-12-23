import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  PasteEngine,
  type ClipboardAdapter,
  type ClipboardSnapshot,
} from '../src/main/paste';

function makeFakeClipboard(initial?: Record<string, Blob | string>): {
  adapter: ClipboardAdapter;
  state: ClipboardSnapshot;
  ops: string[];
  getText(): string;
} {
  const state: ClipboardSnapshot = {
    items: initial ? [{ ...initial }] : [],
  };
  const ops: string[] = [];

  const getText = (): string => {
    const first = state.items[0];
    if (!first) return '';
    const plain = first['text/plain'];
    return typeof plain === 'string' ? plain : '';
  };

  const adapter: ClipboardAdapter = {
    snapshot: async () => {
      ops.push('snapshot');
      return {
        items: state.items.map((item) => ({ ...item })),
      };
    },
    writeText: async (text: string) => {
      ops.push('writeText');
      state.items = [{ 'text/plain': text }];
    },
    readText: async () => getText(),
    restore: async (snap: ClipboardSnapshot) => {
      ops.push('restore');
      state.items = snap.items.map((item) => ({ ...item }));
    },
  };

  return { adapter, state, ops, getText };
}

describe('PasteEngine (Step 4)', () => {
  it('snapshots clipboard, sends Ctrl+V, and restores previous text after delay', async () => {
    const fake = makeFakeClipboard({ 'text/plain': 'Original clipboard text' });
    let restoredStatus: string | null = null;
    const engine = new PasteEngine({
      clipboard: fake.adapter,
      keySender: {
        sendCtrlV: () => {
          fake.ops.push('ctrl+v');
          assert.equal(fake.getText(), 'Dictated sentence.');
        },
      },
      settleBeforePasteMs: 5,
      restoreDelayMs: 30,
      onRestore: (status) => {
        restoredStatus = status;
      },
    });

    const result = await engine.pasteText('Dictated sentence.');
    assert.equal(result.ok, true);
    assert.deepEqual(fake.ops, ['snapshot', 'writeText', 'ctrl+v']);
    assert.ok(result.timings.pasteTotalMs < 200);

    await new Promise((r) => setTimeout(r, 60));
    assert.equal(restoredStatus, 'restored');
    assert.equal(fake.getText(), 'Original clipboard text');
  });

  it('preserves rich HTML, RTF, and image clipboard MIME entries on restore', async () => {
    const pngBlob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' });
    const fake = makeFakeClipboard({
      'text/plain': 'Bold Hello',
      'text/html': '<b>Hello</b>',
      'text/rtf': '{\\rtf1 Hello}',
      'image/png': pngBlob,
    });

    const engine = new PasteEngine({
      clipboard: fake.adapter,
      keySender: { sendCtrlV: () => {} },
      settleBeforePasteMs: 0,
      restoreDelayMs: 25,
    });

    await engine.pasteText('New text');
    await new Promise((r) => setTimeout(r, 50));

    assert.equal(fake.state.items[0]['text/plain'], 'Bold Hello');
    assert.equal(fake.state.items[0]['text/html'], '<b>Hello</b>');
    assert.equal(fake.state.items[0]['text/rtf'], '{\\rtf1 Hello}');
    assert.equal(fake.state.items[0]['image/png'], pngBlob);
  });

  it('restores empty clipboard back to empty', async () => {
    const fake = makeFakeClipboard();
    const engine = new PasteEngine({
      clipboard: fake.adapter,
      keySender: { sendCtrlV: () => {} },
      settleBeforePasteMs: 0,
      restoreDelayMs: 20,
    });

    await engine.pasteText('Hello');
    await new Promise((r) => setTimeout(r, 45));
    assert.equal(fake.state.items.length, 0);
  });

  it('does not overwrite clipboard if the user manually copied something else before restore', async () => {
    const fake = makeFakeClipboard({ 'text/plain': 'Old' });
    let restoredStatus: string | null = null;
    const engine = new PasteEngine({
      clipboard: fake.adapter,
      keySender: { sendCtrlV: () => {} },
      settleBeforePasteMs: 0,
      restoreDelayMs: 30,
      onRestore: (status) => {
        restoredStatus = status;
      },
    });

    await engine.pasteText('Dictated');
    fake.state.items = [{ 'text/plain': 'User copied this manually' }];

    await new Promise((r) => setTimeout(r, 60));
    assert.equal(restoredStatus, 'skipped_changed');
    assert.equal(fake.getText(), 'User copied this manually');
  });

  it('preserves the original clipboard across rapid back-to-back dictations', async () => {
    const fake = makeFakeClipboard({ 'text/plain': 'Very original' });
    const engine = new PasteEngine({
      clipboard: fake.adapter,
      keySender: { sendCtrlV: () => {} },
      settleBeforePasteMs: 0,
      restoreDelayMs: 40,
    });

    await engine.pasteText('First dictation');
    await new Promise((r) => setTimeout(r, 15));
    await engine.pasteText('Second dictation');

    await new Promise((r) => setTimeout(r, 70));
    assert.equal(fake.getText(), 'Very original');
  });

  it('restores clipboard immediately if Ctrl+V dispatch throws', async () => {
    const fake = makeFakeClipboard({ 'text/plain': 'Safe value' });
    const engine = new PasteEngine({
      clipboard: fake.adapter,
      keySender: {
        sendCtrlV: () => {
          throw new Error('SendInput failed');
        },
      },
      settleBeforePasteMs: 0,
      restoreDelayMs: 50,
    });

    const result = await engine.pasteText('Attempted');
    assert.equal(result.ok, false);
    assert.match(result.error ?? '', /SendInput failed/);
    assert.equal(fake.getText(), 'Safe value');
  });

  it('skips clipboard operations for empty text', async () => {
    const fake = makeFakeClipboard({ 'text/plain': 'Keep me' });
    const engine = new PasteEngine({
      clipboard: fake.adapter,
      keySender: { sendCtrlV: () => fake.ops.push('ctrl+v') },
    });

    const result = await engine.pasteText('');
    assert.equal(result.ok, true);
    assert.deepEqual(fake.ops, []);
    assert.equal(fake.getText(), 'Keep me');
  });
});
