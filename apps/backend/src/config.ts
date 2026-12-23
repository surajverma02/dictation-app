import fs from 'node:fs';
import path from 'node:path';

export type SttProviderName = 'groq' | 'gemini' | 'openai' | 'deepgram' | 'mock';
export type LlmProviderName = 'groq' | 'gemini' | 'claude' | 'openai' | 'grok' | 'mock';

export interface BackendConfig {
  host: string;
  port: number;
  /** When false, server refuses to fall back to owner API keys; callers must supply BYOK headers. */
  allowServerKeys: boolean;
  sttProvider: SttProviderName;
  llmProvider: LlmProviderName;
  groqApiKey: string;
  groqSttModel: string;
  groqLlmModel: string;
  geminiApiKey: string;
  geminiSttModel: string;
  geminiLlmModel: string;
  openaiApiKey?: string;
  deepgramApiKey?: string;
  anthropicApiKey?: string;
  xaiApiKey?: string;
  sttTimeoutMs: number;
  llmTimeoutMs: number;
  rateLimitPerMinute: number;
  maxAudioBytes: number;
  maxAudioDurationMs: number;
}

function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return parsed;
}

/**
 * Loads KEY=VALUE pairs from a local .env file without overriding
 * environment variables that are already set by the OS/shell.
 */
export function loadDotEnv(envFilePath?: string): string | null {
  const candidates = envFilePath
    ? [envFilePath]
    : [
        path.resolve(process.cwd(), '.env'),
        path.resolve(__dirname, '..', '.env'),
        path.resolve(__dirname, '..', '..', '..', '.env'),
      ];

  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    const raw = fs.readFileSync(candidate, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      if (!key || process.env[key] !== undefined) continue;
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      process.env[key] = val;
    }
    return candidate;
  }
  return null;
}

function parseSttProvider(raw: string): SttProviderName {
  switch (raw) {
    case 'mock':
    case 'groq':
    case 'openai':
    case 'deepgram':
    case 'gemini':
      return raw;
    default:
      return 'gemini';
  }
}

function parseLlmProvider(raw: string, fallback: SttProviderName): LlmProviderName {
  switch (raw) {
    case 'mock':
    case 'groq':
    case 'gemini':
    case 'claude':
    case 'openai':
    case 'grok':
      return raw;
    default:
      return fallback === 'openai' || fallback === 'deepgram' ? 'gemini' : fallback;
  }
}

export function readConfig(env: NodeJS.ProcessEnv = process.env): BackendConfig {
  const rawStt = (env.STT_PROVIDER ?? 'gemini').trim().toLowerCase();
  const sttProvider = parseSttProvider(rawStt);

  const rawLlm = (env.LLM_PROVIDER ?? sttProvider).trim().toLowerCase();
  const llmProvider = parseLlmProvider(rawLlm, sttProvider);

  const isCloudPort = env.RENDER === 'true' || Boolean(env.PORT?.trim());
  const defaultHost = isCloudPort ? '0.0.0.0' : '127.0.0.1';
  const rawAllowServerKeys = env.ALLOW_SERVER_KEYS?.trim().toLowerCase();
  const allowServerKeys = rawAllowServerKeys !== 'false' && rawAllowServerKeys !== '0';

  return {
    host: env.BACKEND_HOST?.trim() || defaultHost,
    port: parsePositiveInt(env.PORT ?? env.BACKEND_PORT, 4000),
    allowServerKeys,
    sttProvider,
    llmProvider,
    groqApiKey: env.GROQ_API_KEY?.trim() ?? '',
    groqSttModel: env.GROQ_STT_MODEL?.trim() || 'whisper-large-v3-turbo',
    groqLlmModel: env.GROQ_LLM_MODEL?.trim() || 'openai/gpt-oss-20b',
    geminiApiKey: env.GEMINI_API_KEY?.trim() ?? '',
    geminiSttModel: env.GEMINI_STT_MODEL?.trim() || 'gemini-3.1-flash-lite',
    geminiLlmModel: env.GEMINI_LLM_MODEL?.trim() || 'gemini-3.1-flash-lite',
    openaiApiKey: env.OPENAI_API_KEY?.trim() ?? '',
    deepgramApiKey: env.DEEPGRAM_API_KEY?.trim() ?? '',
    anthropicApiKey: env.ANTHROPIC_API_KEY?.trim() ?? '',
    xaiApiKey: env.XAI_API_KEY?.trim() ?? '',
    sttTimeoutMs: parsePositiveInt(env.STT_TIMEOUT_MS, 8000),
    llmTimeoutMs: parsePositiveInt(env.LLM_TIMEOUT_MS, 3000),
    rateLimitPerMinute: parsePositiveInt(env.RATE_LIMIT_PER_MINUTE, 20),
    maxAudioBytes: parsePositiveInt(env.MAX_AUDIO_BYTES, 10 * 1024 * 1024),
    maxAudioDurationMs: parsePositiveInt(env.MAX_AUDIO_DURATION_MS, 120_000),
  };
}
