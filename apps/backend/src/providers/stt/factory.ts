import { BYOK_STT_DEFAULTS, type ByokSttProvider } from '@dictation/shared';
import type { BackendConfig } from '../../config';
import type { SpeechToTextProvider } from '../interfaces';
import { DeepgramSttProvider } from './deepgram';
import { GeminiSttProvider } from './gemini-stt';
import { GroqWhisperProvider } from './groq-whisper';
import { MockSttProvider } from './mock';
import { OpenAiSttProvider } from './openai-stt';

export interface ByokSttRequest {
  provider: Exclude<ByokSttProvider, 'server'>;
  apiKey: string;
  model?: string;
}

export function createSttProvider(config: BackendConfig): SpeechToTextProvider {
  switch (config.sttProvider) {
    case 'mock':
      return new MockSttProvider();
    case 'openai':
      return new OpenAiSttProvider({
        apiKey: config.openaiApiKey ?? '',
        model: BYOK_STT_DEFAULTS.openai,
      });
    case 'deepgram':
      return new DeepgramSttProvider({
        apiKey: config.deepgramApiKey ?? '',
        model: BYOK_STT_DEFAULTS.deepgram,
      });
    case 'gemini':
      return new GeminiSttProvider({
        apiKey: config.geminiApiKey,
        model: config.geminiSttModel,
      });
    case 'groq':
    default:
      return new GroqWhisperProvider({
        apiKey: config.groqApiKey,
        model: config.groqSttModel,
      });
  }
}

export function createByokSttProvider(byok: ByokSttRequest): SpeechToTextProvider {
  const model = byok.model?.trim() || BYOK_STT_DEFAULTS[byok.provider];
  switch (byok.provider) {
    case 'gemini':
      return new GeminiSttProvider({ apiKey: byok.apiKey, model });
    case 'groq':
      return new GroqWhisperProvider({ apiKey: byok.apiKey, model });
    case 'openai':
      return new OpenAiSttProvider({ apiKey: byok.apiKey, model });
    case 'deepgram':
      return new DeepgramSttProvider({ apiKey: byok.apiKey, model });
  }
}
