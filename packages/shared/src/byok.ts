export type ByokSttProvider = 'server' | 'gemini' | 'groq' | 'openai' | 'deepgram';
export type ByokLlmProvider =
  | 'server'
  | 'gemini'
  | 'claude'
  | 'openai'
  | 'groq'
  | 'grok';

export interface ByokPublicConfig {
  /** Optional custom backend URL (e.g. https://dictation-api.onrender.com). */
  backendUrl: string;
  sttProvider: ByokSttProvider;
  sttModel: string;
  hasSttKey: boolean;
  llmProvider: ByokLlmProvider;
  llmModel: string;
  hasLlmKey: boolean;
  encryptionAvailable: boolean;
}

export interface SaveByokInput {
  backendUrl?: string;
  sttProvider?: ByokSttProvider;
  sttModel?: string;
  /** Leave undefined to keep existing saved key; pass '' to clear. */
  sttApiKey?: string;
  llmProvider?: ByokLlmProvider;
  llmModel?: string;
  /** Leave undefined to keep existing saved key; pass '' to clear. */
  llmApiKey?: string;
}

export const BYOK_STT_DEFAULTS: Record<Exclude<ByokSttProvider, 'server'>, string> = {
  gemini: 'gemini-3.1-flash-lite',
  groq: 'whisper-large-v3-turbo',
  openai: 'gpt-4o-mini-transcribe',
  deepgram: 'nova-3',
};

export const BYOK_LLM_DEFAULTS: Record<Exclude<ByokLlmProvider, 'server'>, string> = {
  gemini: 'gemini-3.1-flash-lite',
  claude: 'claude-3-5-haiku-latest',
  openai: 'gpt-4o-mini',
  groq: 'openai/gpt-oss-20b',
  grok: 'grok-3-mini',
};

export const BYOK_STT_LABELS: Record<ByokSttProvider, string> = {
  server: 'Server default',
  gemini: 'Gemini',
  groq: 'Groq (Whisper)',
  openai: 'OpenAI (GPT Transcribe)',
  deepgram: 'Deepgram (Nova-3)',
};

export const BYOK_LLM_LABELS: Record<ByokLlmProvider, string> = {
  server: 'Server default',
  gemini: 'Gemini',
  claude: 'Claude (Anthropic)',
  openai: 'GPT (OpenAI)',
  groq: 'Groq',
  grok: 'Grok (xAI)',
};
