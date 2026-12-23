import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  MAX_RECORDING_BYTES,
  type SaveRecordingPayload,
  type SaveRecordingResult,
  type SavedRecording,
} from '@dictation/shared';

const ID_PATTERN = /^[a-z0-9-]+$/;
const METADATA_FILE = 'recordings.json';

function extensionForMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('ogg')) return '.ogg';
  if (lower.includes('wav')) return '.wav';
  if (lower.includes('mp4') || lower.includes('m4a')) return '.m4a';
  return '.webm';
}

function isAllowedAudioMime(mimeType: string): boolean {
  const lower = mimeType.trim().toLowerCase();
  return lower.startsWith('audio/');
}

/**
 * Local file store for in-flight or failed audio recordings.
 * Audio stays inside userData/recordings and is deleted after paste or discard.
 */
export class AudioStore {
  private readonly dir: string;
  private readonly metadataPath: string;
  private records = new Map<string, SavedRecording>();
  private initialized = false;

  constructor(dir: string) {
    this.dir = path.resolve(dir);
    this.metadataPath = path.join(this.dir, METADATA_FILE);
  }

  async init(): Promise<void> {
    if (this.initialized) {
      return;
    }
    await fs.mkdir(this.dir, { recursive: true });
    await this.loadMetadata();
    this.initialized = true;
  }

  async save(payload: SaveRecordingPayload): Promise<SaveRecordingResult> {
    await this.init();

    if (!(payload.bytes instanceof Uint8Array) || payload.bytes.byteLength === 0) {
      throw new Error('Recording is empty.');
    }
    if (payload.bytes.byteLength > MAX_RECORDING_BYTES) {
      throw new Error(
        `Recording exceeds max allowed size (${Math.round(MAX_RECORDING_BYTES / (1024 * 1024))} MB).`
      );
    }
    if (!isAllowedAudioMime(payload.mimeType)) {
      throw new Error(`Unsupported audio MIME type: ${payload.mimeType}`);
    }

    const writeStartMs = performance.now();
    const createdAtMs = Date.now();
    const shortId = crypto.randomBytes(4).toString('hex');
    const id = `rec-${createdAtMs}-${shortId}`;
    const ext = extensionForMime(payload.mimeType);
    const fileName = `${id}${ext}`;
    const filePath = this.resolveSafePath(fileName);

    await fs.writeFile(filePath, payload.bytes);
    const diskWriteMs = Math.max(0, Math.round(performance.now() - writeStartMs));

    const saveLatencyMs =
      payload.stopToDataMs !== undefined
        ? Math.max(0, Math.round(payload.stopToDataMs + diskWriteMs))
        : diskWriteMs;

    const recording: SavedRecording = {
      id,
      fileName,
      filePath,
      mimeType: payload.mimeType,
      sizeBytes: payload.bytes.byteLength,
      durationMs: Math.max(0, Math.round(payload.durationMs)),
      createdAtMs,
      startLatencyMs: payload.startLatencyMs,
      saveLatencyMs,
    };

    this.records.set(id, recording);
    await this.persistMetadata();

    return { recording, diskWriteMs };
  }

  async list(): Promise<SavedRecording[]> {
    await this.init();
    const items = Array.from(this.records.values());
    items.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return items;
  }

  async readBytes(id: string): Promise<{ bytes: Uint8Array; recording: SavedRecording }> {
    await this.init();
    this.assertValidId(id);

    const recording = this.records.get(id);
    if (!recording) {
      throw new Error(`Recording not found: ${id}`);
    }

    const safePath = this.resolveSafePath(recording.fileName);
    const buffer = await fs.readFile(safePath);
    return {
      bytes: new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength),
      recording,
    };
  }

  async delete(id: string): Promise<boolean> {
    await this.init();
    this.assertValidId(id);

    const recording = this.records.get(id);
    if (!recording) {
      return false;
    }

    const safePath = this.resolveSafePath(recording.fileName);
    try {
      await fs.unlink(safePath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') {
        throw err;
      }
    }

    this.records.delete(id);
    await this.persistMetadata();
    return true;
  }

  async clearAll(): Promise<number> {
    await this.init();
    const ids = Array.from(this.records.keys());
    let deleted = 0;
    for (const id of ids) {
      if (await this.delete(id)) {
        deleted += 1;
      }
    }
    return deleted;
  }

  private assertValidId(id: string): void {
    if (!ID_PATTERN.test(id)) {
      throw new Error('Invalid recording id.');
    }
  }

  private resolveSafePath(fileName: string): string {
    const resolved = path.resolve(this.dir, path.basename(fileName));
    if (!resolved.startsWith(this.dir + path.sep)) {
      throw new Error('Invalid recording file path.');
    }
    return resolved;
  }

  private async loadMetadata(): Promise<void> {
    this.records.clear();
    let raw: string;
    try {
      raw = await fs.readFile(this.metadataPath, 'utf8');
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') {
        return;
      }
      throw err;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }

    if (!Array.isArray(parsed)) {
      return;
    }

    let pruned = false;
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as SavedRecording;
      if (typeof rec.id !== 'string' || !ID_PATTERN.test(rec.id)) continue;
      if (typeof rec.fileName !== 'string') continue;

      const safePath = this.resolveSafePath(rec.fileName);
      try {
        const stat = await fs.stat(safePath);
        if (!stat.isFile()) {
          pruned = true;
          continue;
        }
        this.records.set(rec.id, {
          ...rec,
          filePath: safePath,
          sizeBytes: stat.size,
        });
      } catch {
        pruned = true;
      }
    }

    if (pruned) {
      await this.persistMetadata();
    }
  }

  private async persistMetadata(): Promise<void> {
    const items = Array.from(this.records.values()).sort(
      (a, b) => b.createdAtMs - a.createdAtMs
    );
    await fs.writeFile(this.metadataPath, JSON.stringify(items, null, 2), 'utf8');
  }
}
