import type { HotkeyEvent, HotkeyId, HotkeyStatus } from '@dictation/shared';

const MAX_EVENTS = 20;

export interface HotkeyControllerOptions {
  hotkey: HotkeyId;
  targetKeycode: number;
  /** Monotonic clock in ms for accurate duration measurement. */
  nowMs?: () => number;
  /** Wall-clock Unix timestamp in ms for event display. */
  wallNowMs?: () => number;
  onEvent?: (event: HotkeyEvent) => void;
}

/**
 * Pure state machine for hold-to-talk hotkey detection.
 * Filters OS key auto-repeat events and ignores stray keyup events.
 */
export class HotkeyController {
  private readonly hotkey: HotkeyId;
  private readonly targetKeycode: number;
  private readonly nowMs: () => number;
  private readonly wallNowMs: () => number;
  private readonly onEvent?: (event: HotkeyEvent) => void;

  private isDown = false;
  private pressedAtMonotonicMs: number | null = null;
  private pressedAtWallMs: number | null = null;
  private lastDurationMs: number | null = null;
  private pressCount = 0;
  private releaseCount = 0;
  private errorMessage: string | null = null;
  private events: HotkeyEvent[] = [];

  constructor(options: HotkeyControllerOptions) {
    this.hotkey = options.hotkey;
    this.targetKeycode = options.targetKeycode;
    this.nowMs = options.nowMs ?? (() => performance.now());
    this.wallNowMs = options.wallNowMs ?? (() => Date.now());
    this.onEvent = options.onEvent;
  }

  /** Returns the emitted event on an idle -> holding transition, otherwise null. */
  handleKeyDown(keycode: number): HotkeyEvent | null {
    if (keycode !== this.targetKeycode || this.isDown) {
      return null;
    }

    this.errorMessage = null;
    this.isDown = true;
    this.pressedAtMonotonicMs = this.nowMs();
    this.pressedAtWallMs = this.wallNowMs();
    this.pressCount += 1;

    const event: HotkeyEvent = {
      type: 'pressed',
      hotkey: this.hotkey,
      keycode,
      timestampMs: this.pressedAtWallMs,
    };
    this.recordEvent(event);
    this.onEvent?.(event);
    return event;
  }

  /** Returns the emitted event on a holding -> idle transition, otherwise null. */
  handleKeyUp(keycode: number): HotkeyEvent | null {
    if (keycode !== this.targetKeycode || !this.isDown) {
      return null;
    }

    const elapsed =
      this.pressedAtMonotonicMs === null
        ? 0
        : Math.max(0, Math.round(this.nowMs() - this.pressedAtMonotonicMs));

    this.isDown = false;
    this.pressedAtMonotonicMs = null;
    this.pressedAtWallMs = null;
    this.lastDurationMs = elapsed;
    this.releaseCount += 1;

    const event: HotkeyEvent = {
      type: 'released',
      hotkey: this.hotkey,
      keycode,
      timestampMs: this.wallNowMs(),
      durationMs: elapsed,
    };
    this.recordEvent(event);
    this.onEvent?.(event);
    return event;
  }

  markError(message: string): void {
    this.isDown = false;
    this.pressedAtMonotonicMs = null;
    this.pressedAtWallMs = null;
    this.errorMessage = message;
  }

  resetHoldingState(): void {
    this.isDown = false;
    this.pressedAtMonotonicMs = null;
    this.pressedAtWallMs = null;
  }

  getStatus(): HotkeyStatus {
    return {
      state: this.errorMessage ? 'error' : this.isDown ? 'holding' : 'idle',
      hotkey: this.hotkey,
      pressedAtMs: this.pressedAtWallMs,
      lastDurationMs: this.lastDurationMs,
      pressCount: this.pressCount,
      releaseCount: this.releaseCount,
      errorMessage: this.errorMessage,
      events: [...this.events],
    };
  }

  private recordEvent(event: HotkeyEvent): void {
    this.events.unshift(event);
    if (this.events.length > MAX_EVENTS) {
      this.events.length = MAX_EVENTS;
    }
  }
}
