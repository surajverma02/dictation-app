import type { PasteResult, PasteTimings } from '@dictation/shared';

export interface ClipboardSnapshot {
  /** Preserved MIME payloads per clipboard item (e.g. text/plain, text/html, image/png). */
  items: Array<Record<string, Blob | string>>;
}

export interface RichClipboardContent {
  text: string;
  html?: string;
  pngBytes?: Uint8Array;
}

export interface ClipboardAdapter {
  snapshot(): Promise<ClipboardSnapshot>;
  writeText(text: string): Promise<void>;
  writeRich(content: RichClipboardContent): Promise<void>;
  readText(): Promise<string>;
  restore(snapshot: ClipboardSnapshot): Promise<void>;
}

export interface KeySender {
  sendCtrlV(): void;
}

export interface PasteEngineOptions {
  clipboard: ClipboardAdapter;
  keySender: KeySender;
  /** Brief wait after writing clipboard before dispatching Ctrl+V (ms). */
  settleBeforePasteMs?: number;
  /** Delay after Ctrl+V before restoring the previous clipboard (ms). */
  restoreDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  onRestore?: (status: 'restored' | 'skipped_changed' | 'error', error?: string) => void;
}

function defaultSleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isSnapshotEmpty(snap: ClipboardSnapshot): boolean {
  return snap.items.length === 0 || snap.items.every((item) => Object.keys(item).length === 0);
}

/**
 * Snapshots the user's clipboard (all readable MIME types via Electron 45 ClipboardItem),
 * pastes plain text or dual-format rich HTML+Markdown with Ctrl+V, and restores the
 * previous clipboard after a short delay.
 */
export class PasteEngine {
  private readonly clipboard: ClipboardAdapter;
  private readonly keySender: KeySender;
  private readonly settleBeforePasteMs: number;
  private readonly restoreDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly onRestore?: PasteEngineOptions['onRestore'];

  private restoreTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingRestoreSnapshot: ClipboardSnapshot | null = null;
  private generation = 0;

  constructor(options: PasteEngineOptions) {
    this.clipboard = options.clipboard;
    this.keySender = options.keySender;
    this.settleBeforePasteMs = options.settleBeforePasteMs ?? 15;
    this.restoreDelayMs = options.restoreDelayMs ?? 300;
    this.sleep = options.sleep ?? defaultSleep;
    this.onRestore = options.onRestore;
  }

  async pasteText(text: string): Promise<PasteResult> {
    return this.pasteContent({ text });
  }

  async pasteRich(content: RichClipboardContent): Promise<PasteResult> {
    return this.pasteContent(content);
  }

  private async pasteContent(content: RichClipboardContent): Promise<PasteResult> {
    const totalStartMs = performance.now();
    const zeroTimings: PasteTimings = {
      snapshotMs: 0,
      writeMs: 0,
      settleMs: 0,
      sendKeyMs: 0,
      pasteTotalMs: 0,
      restoreDelayMs: this.restoreDelayMs,
    };

    if (!content.text && !content.html && !content.pngBytes) {
      return { ok: true, timings: zeroTimings };
    }

    let snapshot: ClipboardSnapshot;
    const snapStartMs = performance.now();
    if (this.restoreTimer !== null && this.pendingRestoreSnapshot !== null) {
      clearTimeout(this.restoreTimer);
      this.restoreTimer = null;
      snapshot = this.pendingRestoreSnapshot;
    } else {
      snapshot = await this.clipboard.snapshot();
    }
    const snapshotMs = Math.max(0, Math.round(performance.now() - snapStartMs));

    this.generation += 1;
    const myGeneration = this.generation;
    this.pendingRestoreSnapshot = snapshot;

    const writeStartMs = performance.now();
    try {
      if (content.html || content.pngBytes) {
        await this.clipboard.writeRich(content);
      } else {
        await this.clipboard.writeText(content.text);
      }
    } catch (err) {
      this.pendingRestoreSnapshot = null;
      const message = err instanceof Error ? err.message : 'Failed to write to clipboard.';
      return {
        ok: false,
        error: message,
        timings: {
          ...zeroTimings,
          snapshotMs,
          writeMs: Math.max(0, Math.round(performance.now() - writeStartMs)),
          pasteTotalMs: Math.max(0, Math.round(performance.now() - totalStartMs)),
        },
      };
    }
    const writeMs = Math.max(0, Math.round(performance.now() - writeStartMs));

    const settleStartMs = performance.now();
    await this.sleep(this.settleBeforePasteMs);
    const settleMs = Math.max(0, Math.round(performance.now() - settleStartMs));

    const keyStartMs = performance.now();
    try {
      this.keySender.sendCtrlV();
    } catch (err) {
      const sendKeyMs = Math.max(0, Math.round(performance.now() - keyStartMs));
      const message = err instanceof Error ? err.message : 'Failed to send Ctrl+V.';
      await this.restoreIfUnchanged(snapshot, content.text, myGeneration);
      return {
        ok: false,
        error: message,
        timings: {
          snapshotMs,
          writeMs,
          settleMs,
          sendKeyMs,
          pasteTotalMs: Math.max(0, Math.round(performance.now() - totalStartMs)),
          restoreDelayMs: this.restoreDelayMs,
        },
      };
    }
    const sendKeyMs = Math.max(0, Math.round(performance.now() - keyStartMs));
    const pasteTotalMs = Math.max(0, Math.round(performance.now() - totalStartMs));

    this.restoreTimer = setTimeout(() => {
      void this.restoreIfUnchanged(snapshot, content.text, myGeneration);
    }, this.restoreDelayMs);

    return {
      ok: true,
      timings: {
        snapshotMs,
        writeMs,
        settleMs,
        sendKeyMs,
        pasteTotalMs,
        restoreDelayMs: this.restoreDelayMs,
      },
    };
  }

  dispose(): void {
    if (this.restoreTimer !== null) {
      clearTimeout(this.restoreTimer);
      this.restoreTimer = null;
      const snap = this.pendingRestoreSnapshot;
      this.pendingRestoreSnapshot = null;
      if (snap) {
        void this.clipboard.restore(snap).catch(() => {});
      }
    }
  }

  private async restoreIfUnchanged(
    snapshot: ClipboardSnapshot,
    pastedText: string,
    expectedGeneration: number
  ): Promise<void> {
    if (this.generation !== expectedGeneration) {
      return;
    }
    this.restoreTimer = null;
    this.pendingRestoreSnapshot = null;

    try {
      const currentText = await this.clipboard.readText();
      if (pastedText && currentText !== pastedText) {
        this.onRestore?.('skipped_changed');
        return;
      }
      await this.clipboard.restore(snapshot);
      this.onRestore?.('restored');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.onRestore?.('error', message);
    }
  }
}
