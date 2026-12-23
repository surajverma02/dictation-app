import { BYOK_LLM_DEFAULTS, type ByokLlmProvider } from '@dictation/shared';
import type { BackendConfig } from '../../config';
import type { CleanupLLMProvider } from '../interfaces';
import { AnthropicLlmProvider } from './anthropic-llm';
import { GeminiCleanupProvider } from './gemini-llm';
import { GroqCleanupProvider } from './groq-llm';
import { MockCleanupProvider } from './mock';
import { OpenAiCompatibleLlmProvider } from './openai-compatible-llm';

const OPENAI_CHAT_URL = 'https://api.openai.com/v1/chat/completions';
const XAI_CHAT_URL = 'https://api.x.ai/v1/chat/completions';

export interface ByokLlmRequest {
  provider: Exclude<ByokLlmProvider, 'server'>;
  apiKey: string;
  model?: string;
}

export function createLlmProvider(config: BackendConfig): CleanupLLMProvider {
  switch (config.llmProvider) {
    case 'mock':
      return new MockCleanupProvider();
    case 'groq':
      return new GroqCleanupProvider({
        apiKey: config.groqApiKey,
        model: config.groqLlmModel,
      });
    case 'claude':
      return new AnthropicLlmProvider({
        apiKey: config.anthropicApiKey ?? '',
        model: BYOK_LLM_DEFAULTS.claude,
      });
    case 'openai':
      return new OpenAiCompatibleLlmProvider({
        name: 'openai',
        apiKey: config.openaiApiKey ?? '',
        model: BYOK_LLM_DEFAULTS.openai,
        endpointUrl: OPENAI_CHAT_URL,
      });
    case 'grok':
      return new OpenAiCompatibleLlmProvider({
        name: 'grok',
        apiKey: config.xaiApiKey ?? '',
        model: BYOK_LLM_DEFAULTS.grok,
        endpointUrl: XAI_CHAT_URL,
      });
    case 'gemini':
    default:
      return new GeminiCleanupProvider({
        apiKey: config.geminiApiKey,
        model: config.geminiLlmModel,
      });
  }
}

export function createByokLlmProvider(byok: ByokLlmRequest): CleanupLLMProvider {
  const model = byok.model?.trim() || BYOK_LLM_DEFAULTS[byok.provider];
  switch (byok.provider) {
    case 'gemini':
      return new GeminiCleanupProvider({ apiKey: byok.apiKey, model });
    case 'claude':
      return new AnthropicLlmProvider({ apiKey: byok.apiKey, model });
    case 'openai':
      return new OpenAiCompatibleLlmProvider({
        name: 'openai',
        apiKey: byok.apiKey,
        model,
        endpointUrl: OPENAI_CHAT_URL,
      });
    case 'groq':
      return new GroqCleanupProvider({ apiKey: byok.apiKey, model });
    case 'grok':
      return new OpenAiCompatibleLlmProvider({
        name: 'grok',
        apiKey: byok.apiKey,
        model,
        endpointUrl: XAI_CHAT_URL,
      });
  }
}
