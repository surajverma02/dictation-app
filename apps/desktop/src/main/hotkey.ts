import { uIOhook, UiohookKey, type UiohookKeyboardEvent } from 'uiohook-napi';
import type { HotkeyEvent, HotkeyId, HotkeyStatus } from '@dictation/shared';
import { HotkeyController } from './hotkey-controller';

const HOTKEY_TO_KEYCODE: Record<HotkeyId, number> = {
  RightCtrl: UiohookKey.CtrlRight,
  RightAlt: UiohookKey.AltRight,
  F8: UiohookKey.F8,
};

export interface HotkeyListenerCallbacks {
  onStatusChange: (status: HotkeyStatus) => void;
  onEvent?: (event: HotkeyEvent) => void;
}

/**
 * Global Windows keyboard hook wrapper powered by uiohook-napi.
 * Note: uiohook-napi is passive (it observes keystrokes without blocking them).
 */
export class HotkeyListener {
  private hotkey: HotkeyId;
  private targetKeycode: number;
  private controller: HotkeyController;
  private readonly callbacks: HotkeyListenerCallbacks;
  private started = false;

  private readonly handleKeyDown = (e: UiohookKeyboardEvent): void => {
    const event = this.controller.handleKeyDown(e.keycode);
    if (event) {
      console.info(
        `[hotkey] pressed key=${event.hotkey} code=${event.keycode} at=${event.timestampMs}`
      );
      this.callbacks.onEvent?.(event);
      this.callbacks.onStatusChange(this.controller.getStatus());
    }
  };

  private readonly handleKeyUp = (e: UiohookKeyboardEvent): void => {
    const event = this.controller.handleKeyUp(e.keycode);
    if (event) {
      console.info(
        `[hotkey] released key=${event.hotkey} code=${event.keycode} durationMs=${event.durationMs}`
      );
      this.callbacks.onEvent?.(event);
      this.callbacks.onStatusChange(this.controller.getStatus());
    }
  };

  constructor(hotkey: HotkeyId, callbacks: HotkeyListenerCallbacks) {
    this.hotkey = hotkey;
    this.targetKeycode = HOTKEY_TO_KEYCODE[hotkey];
    this.callbacks = callbacks;
    this.controller = new HotkeyController({
      hotkey,
      targetKeycode: this.targetKeycode,
    });
  }

  setHotkey(nextHotkey: HotkeyId): void {
    if (this.hotkey === nextHotkey) return;
    this.hotkey = nextHotkey;
    this.targetKeycode = HOTKEY_TO_KEYCODE[nextHotkey];
    this.controller = new HotkeyController({
      hotkey: this.hotkey,
      targetKeycode: this.targetKeycode,
    });
    console.info(`[hotkey] switched key=${this.hotkey} code=${this.targetKeycode}`);
    this.callbacks.onStatusChange(this.controller.getStatus());
  }

  start(): void {
    if (this.started) {
      return;
    }

    const startMs = performance.now();
    try {
      uIOhook.on('keydown', this.handleKeyDown);
      uIOhook.on('keyup', this.handleKeyUp);
      uIOhook.start();
      this.started = true;
      const elapsedMs = Math.round(performance.now() - startMs);
      console.info(
        `[hotkey] listener started key=${this.hotkey} code=${this.targetKeycode} initMs=${elapsedMs}`
      );
    } catch (err) {
      uIOhook.removeListener('keydown', this.handleKeyDown);
      uIOhook.removeListener('keyup', this.handleKeyUp);
      const message =
        err instanceof Error ? err.message : 'Failed to start global hotkey hook.';
      console.error(`[hotkey] failed to start: ${message}`);
      this.controller.markError(message);
      this.callbacks.onStatusChange(this.controller.getStatus());
      throw err;
    }
  }

  stop(): void {
    if (!this.started) {
      return;
    }

    uIOhook.removeListener('keydown', this.handleKeyDown);
    uIOhook.removeListener('keyup', this.handleKeyUp);
    try {
      uIOhook.stop();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.warn(`[hotkey] stop warning: ${message}`);
    }
    this.started = false;
    this.controller.resetHoldingState();
    console.info('[hotkey] listener stopped');
  }

  getStatus(): HotkeyStatus {
    return this.controller.getStatus();
  }
}
