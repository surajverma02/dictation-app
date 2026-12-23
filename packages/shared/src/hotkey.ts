export type HotkeyId = 'RightCtrl' | 'RightAlt' | 'F8';

export type HotkeyState = 'idle' | 'holding' | 'error';

export type HotkeyEventType = 'pressed' | 'released';

export interface HotkeyEvent {
  type: HotkeyEventType;
  hotkey: HotkeyId;
  keycode: number;
  /** Wall-clock Unix timestamp in ms for UI display. */
  timestampMs: number;
  /** Monotonic elapsed hold duration in ms (present on release). */
  durationMs?: number;
}

export interface HotkeyStatus {
  state: HotkeyState;
  hotkey: HotkeyId;
  pressedAtMs: number | null;
  lastDurationMs: number | null;
  pressCount: number;
  releaseCount: number;
  errorMessage: string | null;
  events: HotkeyEvent[];
}

export interface HotkeyMetadata {
  id: HotkeyId;
  label: string;
}

export const DEFAULT_HOTKEY: HotkeyId = 'RightCtrl';

export const HOTKEY_LABELS: Record<HotkeyId, string> = {
  RightCtrl: 'Right Ctrl',
  RightAlt: 'Right Alt',
  F8: 'F8',
};
