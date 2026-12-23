import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { MAX_RECORDING_BYTES } from '@dictation/shared';
import { AudioStore } from '../src/main/audio-store';

describe('AudioStore', () => {
  let tempDir: string;
  let store: AudioStore;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dictation-audio-test-'));
    store = new AudioStore(tempDir);
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('saves, lists, reads, and deletes a recording cleanly', async () => {
    const sample = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02, 0x03]);
    const saved = await store.save({
      bytes: sample,
      mimeType: 'audio/webm;codecs=opus',
      durationMs: 2400,
      startLatencyMs: 14,
      stopToDataMs: 28,
    });

    assert.equal(saved.recording.sizeBytes, sample.byteLength);
    assert.equal(saved.recording.durationMs, 2400);
    assert.ok(saved.recording.fileName.endsWith('.webm'));
    assert.ok(saved.diskWriteMs >= 0);

    const list = await store.list();
    assert.equal(list.length, 1);
    assert.equal(list[0].id, saved.recording.id);

    const loaded = await store.readBytes(saved.recording.id);
    assert.deepEqual(Array.from(loaded.bytes), Array.from(sample));

    const deleted = await store.delete(saved.recording.id);
    assert.equal(deleted, true);
    assert.equal((await store.list()).length, 0);

    await assert.rejects(() => fs.stat(saved.recording.filePath));
  });

  it('persists metadata across store instances and prunes missing files', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const first = await store.save({
      bytes,
      mimeType: 'audio/webm',
      durationMs: 1000,
    });
    const second = await store.save({
      bytes,
      mimeType: 'audio/ogg;codecs=opus',
      durationMs: 1500,
    });

    // Simulate a file manually removed outside the app.
    await fs.unlink(first.recording.filePath);

    const reopened = new AudioStore(tempDir);
    const items = await reopened.list();
    assert.equal(items.length, 1);
    assert.equal(items[0].id, second.recording.id);
    assert.ok(items[0].fileName.endsWith('.ogg'));
  });

  it('rejects empty buffers, oversized payloads, invalid mime types, and bad ids', async () => {
    await assert.rejects(
      () =>
        store.save({
          bytes: new Uint8Array(0),
          mimeType: 'audio/webm',
          durationMs: 500,
        }),
      /empty/i
    );

    await assert.rejects(
      () =>
        store.save({
          bytes: new Uint8Array(MAX_RECORDING_BYTES + 1),
          mimeType: 'audio/webm',
          durationMs: 500,
        }),
      /max allowed size/i
    );

    await assert.rejects(
      () =>
        store.save({
          bytes: new Uint8Array([1, 2, 3]),
          mimeType: 'text/plain',
          durationMs: 500,
        }),
      /unsupported audio mime/i
    );

    await assert.rejects(() => store.readBytes('../secret'), /invalid recording id/i);
    await assert.rejects(() => store.delete('..\\secret'), /invalid recording id/i);
  });

  it('clears all saved recordings', async () => {
    const bytes = new Uint8Array([10, 20, 30]);
    await store.save({ bytes, mimeType: 'audio/webm', durationMs: 600 });
    await store.save({ bytes, mimeType: 'audio/webm', durationMs: 900 });

    const count = await store.clearAll();
    assert.equal(count, 2);
    assert.equal((await store.list()).length, 0);
  });
});
