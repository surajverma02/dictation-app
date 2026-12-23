import type { DiagramData } from './diagram';
import type { TableData } from './table';

export type DictationLanguage = 'auto' | 'en' | 'hi' | 'hinglish';

export type HinglishScript = 'roman' | 'devanagari';

export type DictateResultType = 'text' | 'table' | 'diagram';

export type CleanupStatus =
  | 'ok'
  | 'fallback_timeout'
  | 'fallback_error'
  | 'fallback_invalid'
  | 'fallback_not_configured'
  | 'skipped_empty';

export interface DictateTimings {
  /** Total time from Electron sending request to receiving parsed response (ms). */
  roundTripMs?: number;
  /** Time backend spent reading & validating the multipart upload (ms). */
  parseMs: number;
  /** Total time spent in speech-to-text (including retry if any) (ms). */
  sttMs: number;
  /** Number of STT attempts made (1 on normal success, 2 if retried once). */
  sttAttempts: number;
  /** Time spent in cleanup LLM (ms). */
  llmMs: number;
  /** Total time spent on the backend (ms). */
  backendTotalMs: number;
}

export interface DictateResponse {
  requestId: string;
  type: DictateResultType;
  /** Final text content (cleaned text, Markdown table, or Mermaid code). */
  content: string;
  /** Structured table payload when type === 'table'. */
  table?: TableData;
  /** Structured flow diagram payload when type === 'diagram'. */
  diagram?: DiagramData;
  /** Literal speech-to-text output before cleanup. */
  rawTranscript: string;
  provider: string;
  model: string;
  /** Cleanup LLM provider & model metadata. */
  llmProvider?: string;
  llmModel?: string;
  cleanupStatus?: CleanupStatus;
  timings: DictateTimings;
}

export type DictateErrorCode =
  | 'INVALID_TOKEN'
  | 'RATE_LIMITED'
  | 'INVALID_REQUEST'
  | 'PAYLOAD_TOO_LARGE'
  | 'AUDIO_TOO_LONG'
  | 'STT_NOT_CONFIGURED'
  | 'STT_FAILED'
  | 'STT_TIMEOUT'
  | 'NETWORK_ERROR'
  | 'INTERNAL_ERROR';

export interface DictateErrorBody {
  error: {
    code: DictateErrorCode;
    message: string;
    retryable: boolean;
  };
  requestId?: string;
}

export interface DictateRequestOptions {
  recordingId: string;
  language: DictationLanguage;
  hinglishScript: HinglishScript;
  personalDictionary: string[];
  /** When true, main process pastes text at cursor and deletes audio on success. */
  autoPaste?: boolean;
}

export interface PasteTimings {
  snapshotMs: number;
  writeMs: number;
  settleMs: number;
  sendKeyMs: number;
  /** Time from starting paste to Ctrl+V dispatched (target <= 200 ms). */
  pasteTotalMs: number;
  /** Delay after Ctrl+V before restoring the previous clipboard (ms). */
  restoreDelayMs: number;
}

export interface PasteResult {
  ok: boolean;
  error?: string;
  timings: PasteTimings;
}

export interface DictateClientResult {
  ok: boolean;
  response?: DictateResponse;
  error?: DictateErrorBody['error'];
  roundTripMs: number;
  /** Whether the recording was kept on disk for retry. */
  keptForRetry: boolean;
  /** Present when autoPaste was requested and STT succeeded. */
  paste?: PasteResult;
  /** True when the local audio file was deleted after a successful paste. */
  audioDeleted?: boolean;
}

export interface HealthResponse {
  status: 'ok';
  sttProvider: string;
  sttConfigured: boolean;
  llmProvider: string;
  llmConfigured: boolean;
  allowServerKeys?: boolean;
  byokSupported?: boolean;
  maxAudioBytes: number;
  maxDurationMs: number;
}

export const LANGUAGE_LABELS: Record<DictationLanguage, string> = {
  auto: 'Auto-detect',
  en: 'English',
  hi: 'Hindi',
  hinglish: 'Hinglish',
};

export const HINGLISH_SCRIPT_LABELS: Record<HinglishScript, string> = {
  roman: 'Roman (kal meeting hai)',
  devanagari: 'Devanagari (कल मीटिंग है)',
};
