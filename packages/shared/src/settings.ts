import type {
  CleanupStatus,
  DictateResultType,
  DictationLanguage,
  HinglishScript,
} from './api';
import { DEFAULT_HOTKEY, type HotkeyId } from './hotkey';

export type ThemeMode = 'day' | 'night';

export interface AppSettings {
  hotkey: HotkeyId;
  /** Audio input deviceId from enumerateDevices(), or empty string for system default. */
  microphoneDeviceId: string;
  language: DictationLanguage;
  hinglishScript: HinglishScript;
  personalDictionary: string[];
  autoPaste: boolean;
  /** When false, floating widget appears only while listening, processing, done, or errored. */
  alwaysShowWidget: boolean;
  /** UI color mode: warm parchment day or charcoal-gold night. */
  theme: ThemeMode;
}

export const DEFAULT_SETTINGS: AppSettings = {
  hotkey: DEFAULT_HOTKEY,
  microphoneDeviceId: '',
  language: 'auto',
  hinglishScript: 'roman',
  personalDictionary: [],
  autoPaste: true,
  alwaysShowWidget: false,
  theme: 'day',
};

import type { DiagramData } from './diagram';
import type { TableData } from './table';

export interface HistoryItem {
  id: string;
  createdAtMs: number;
  type: DictateResultType;
  content: string;
  rawTranscript: string;
  table?: TableData;
  diagram?: DiagramData;
  durationMs: number;
  cleanupStatus?: CleanupStatus;
  totalMs?: number;
}

export const MAX_HISTORY_ITEMS = 100;

export type WidgetMode = 'idle' | 'listening' | 'processing' | 'done' | 'error';

export interface WidgetState {
  mode: WidgetMode;
  hotkey: HotkeyId;
  message: string;
  /** Unix ms when recording started (used for live elapsed timer in widget). */
  startedAtMs: number | null;
  /** Failed recording ID available for one-click retry from the error widget. */
  failedRecordingId: string | null;
  lastDurationMs?: number;
}

export const INITIAL_WIDGET_STATE: WidgetState = {
  mode: 'idle',
  hotkey: DEFAULT_HOTKEY,
  message: 'Ready',
  startedAtMs: null,
  failedRecordingId: null,
};
