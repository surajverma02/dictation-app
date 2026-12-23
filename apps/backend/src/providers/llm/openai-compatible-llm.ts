import {
  buildCleanupSystemPrompt,
  wrapTranscriptInput,
} from '../../prompts/cleanup';
import {
  LlmError,
  type CleanupLLMProvider,
  type LlmCleanupInput,
  type LlmCleanupOutput,
} from '../interfaces';

interface OpenAIChatResponse {
  choices?: Array<{ message?: { content?: string } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
}

/**
 * Shared OpenAI-compatible Chat Completions adapter used for:
 * - OpenAI (GPT): https://api.openai.com/v1/chat/completions
 * - Groq:         https://api.groq.com/openai/v1/chat/completions
 * - Grok (xAI):   https://api.x.ai/v1/chat/completions
 */
export class OpenAiCompatibleLlmProvider implements CleanupLLMProvider {
  readonly name: string;
  readonly model: string;
  private readonly apiKey: string;
  private readonly endpointUrl: string;

  constructor(options: {
    name: string;
    apiKey: string;
    model: string;
    endpointUrl: string;
  }) {
    this.name = options.name;
    this.apiKey = options.apiKey.trim();
    this.model = options.model.trim();
    this.endpointUrl = options.endpointUrl;
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  async cleanup(input: LlmCleanupInput): Promise<LlmCleanupOutput> {
    if (!this.isConfigured()) {
      throw new LlmError(`${this.name} API key is not configured.`, 'LLM_NOT_CONFIGURED');
    }

    const systemPrompt = input.systemPromptOverride ?? buildCleanupSystemPrompt(input);
    const payload: Record<string, unknown> = {
      model: this.model,
      temperature: 0,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: wrapTranscriptInput(input.rawTranscript) },
      ],
    };
    if (input.expectJson) {
      payload.response_format = { type: 'json_object' };
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), input.timeoutMs);

    try {
      const response = await fetch(this.endpointUrl, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new LlmError(
          `${this.name} cleanup returned HTTP ${response.status}.`,
          'LLM_FAILED'
        );
      }

      const data = (await response.json()) as OpenAIChatResponse;
      const cleanedText = (data.choices?.[0]?.message?.content ?? '').trim();

      return {
        cleanedText,
        provider: this.name,
        model: this.model,
        usage: data.usage
          ? {
              inputTokens: data.usage.prompt_tokens,
              outputTokens: data.usage.completion_tokens,
            }
          : undefined,
      };
    } catch (err) {
      if (err instanceof LlmError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new LlmError(
          `${this.name} cleanup timed out after ${input.timeoutMs} ms.`,
          'LLM_TIMEOUT'
        );
      }
      throw new LlmError(`Could not reach ${this.name} for cleanup.`, 'LLM_FAILED');
    } finally {
      clearTimeout(timeoutId);
    }
  }
}
