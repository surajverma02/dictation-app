import type { DictationLanguage, HinglishScript } from '@dictation/shared';

export interface SttInput {
  audioBytes: Uint8Array;
  mimeType: string;
  language: DictationLanguage;
  hinglishScript: HinglishScript;
  personalDictionary: string[];
  timeoutMs: number;
}

export interface SttOutput {
  transcript: string;
  provider: string;
  model: string;
  /** Optional numeric token usage for latency/cost debugging (never text). */
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    thoughtTokens?: number;
  };
}

export class SttError extends Error {
  readonly code: 'STT_NOT_CONFIGURED' | 'STT_TIMEOUT' | 'STT_FAILED';
  readonly retryable: boolean;
  readonly httpStatus: number;
  readonly upstreamStatus?: number;

  constructor(
    message: string,
    options: {
      code: 'STT_NOT_CONFIGURED' | 'STT_TIMEOUT' | 'STT_FAILED';
      retryable: boolean;
      httpStatus: number;
      upstreamStatus?: number;
    }
  ) {
    super(message);
    this.name = 'SttError';
    this.code = codeFrom(options.code);
    this.retryable = options.retryable;
    this.httpStatus = options.httpStatus;
    this.upstreamStatus = options.upstreamStatus;
  }
}

function codeFrom(
  code: 'STT_NOT_CONFIGURED' | 'STT_TIMEOUT' | 'STT_FAILED'
): 'STT_NOT_CONFIGURED' | 'STT_TIMEOUT' | 'STT_FAILED' {
  return code;
}

/**
 * Provider-agnostic interface for Speech-to-Text.
 * Swap Groq Whisper, Deepgram Nova-3, OpenAI, or a mock provider without
 * changing the server or desktop client.
 */
export interface SpeechToTextProvider {
  readonly name: string;
  readonly model: string;
  isConfigured(): boolean;
  transcribe(input: SttInput): Promise<SttOutput>;
}

export interface LlmCleanupInput {
  rawTranscript: string;
  language: DictationLanguage;
  hinglishScript: HinglishScript;
  personalDictionary: string[];
  timeoutMs: number;
  /** Optional custom system prompt (used for table/diagram extraction). */
  systemPromptOverride?: string;
  /** When true, request strict JSON output from the LLM provider. */
  expectJson?: boolean;
}

export interface LlmCleanupOutput {
  cleanedText: string;
  provider: string;
  model: string;
  /** Optional numeric token usage for latency/cost debugging (never text). */
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    thoughtTokens?: number;
  };
}

export class LlmError extends Error {
  readonly code: 'LLM_NOT_CONFIGURED' | 'LLM_TIMEOUT' | 'LLM_FAILED';

  constructor(
    message: string,
    code: 'LLM_NOT_CONFIGURED' | 'LLM_TIMEOUT' | 'LLM_FAILED'
  ) {
    super(message);
    this.name = 'LlmError';
    this.code = code;
  }
}

/**
 * Provider-agnostic interface for cleanup LLM formatting.
 * Swap Gemini, Groq, OpenAI, Anthropic, or mock without touching server flow.
 */
export interface CleanupLLMProvider {
  readonly name: string;
  readonly model: string;
  isConfigured(): boolean;
  cleanup(input: LlmCleanupInput): Promise<LlmCleanupOutput>;
}
