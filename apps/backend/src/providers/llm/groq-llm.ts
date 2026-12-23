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

const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';

interface OpenAIChatResponse {
  choices?: Array<{
    message?: {
      content?: string;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  };
}

export class GroqCleanupProvider implements CleanupLLMProvider {
  readonly name = 'groq';
  readonly model: string;
  private readonly apiKey: string;

  constructor(options: { apiKey: string; model?: string }) {
    this.apiKey = options.apiKey.trim();
    this.model = options.model?.trim() || 'openai/gpt-oss-20b';
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  async cleanup(input: LlmCleanupInput): Promise<LlmCleanupOutput> {
    if (!this.isConfigured()) {
      throw new LlmError('GROQ_API_KEY is not configured.', 'LLM_NOT_CONFIGURED');
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), input.timeoutMs);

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

    try {
      const response = await fetch(GROQ_CHAT_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new LlmError(`Groq cleanup returned HTTP ${response.status}.`, 'LLM_FAILED');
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
          `Groq cleanup timed out after ${input.timeoutMs} ms.`,
          'LLM_TIMEOUT'
        );
      }
      throw new LlmError('Could not reach Groq for cleanup.', 'LLM_FAILED');
    } finally {
      clearTimeout(timeoutId);
    }
  }
}
