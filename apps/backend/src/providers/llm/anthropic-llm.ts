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

const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages';

interface AnthropicResponse {
  content?: Array<{ type?: string; text?: string }>;
  usage?: { input_tokens?: number; output_tokens?: number };
}

export class AnthropicLlmProvider implements CleanupLLMProvider {
  readonly name = 'claude';
  readonly model: string;
  private readonly apiKey: string;

  constructor(options: { apiKey: string; model?: string }) {
    this.apiKey = options.apiKey.trim();
    this.model = options.model?.trim() || 'claude-3-5-haiku-latest';
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  async cleanup(input: LlmCleanupInput): Promise<LlmCleanupOutput> {
    if (!this.isConfigured()) {
      throw new LlmError('Anthropic API key is not configured.', 'LLM_NOT_CONFIGURED');
    }

    const systemPrompt = input.systemPromptOverride ?? buildCleanupSystemPrompt(input);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), input.timeoutMs);

    try {
      const response = await fetch(ANTHROPIC_MESSAGES_URL, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: this.model,
          max_tokens: 1024,
          temperature: 0,
          system: systemPrompt,
          messages: [
            { role: 'user', content: wrapTranscriptInput(input.rawTranscript) },
          ],
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new LlmError(`Claude cleanup returned HTTP ${response.status}.`, 'LLM_FAILED');
      }

      const data = (await response.json()) as AnthropicResponse;
      const cleanedText = (data.content ?? [])
        .filter((part) => part.type === 'text' && typeof part.text === 'string')
        .map((part) => part.text ?? '')
        .join('')
        .trim();

      return {
        cleanedText,
        provider: this.name,
        model: this.model,
        usage: data.usage
          ? {
              inputTokens: data.usage.input_tokens,
              outputTokens: data.usage.output_tokens,
            }
          : undefined,
      };
    } catch (err) {
      if (err instanceof LlmError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new LlmError(
          `Claude cleanup timed out after ${input.timeoutMs} ms.`,
          'LLM_TIMEOUT'
        );
      }
      throw new LlmError('Could not reach Anthropic Claude.', 'LLM_FAILED');
    } finally {
      clearTimeout(timeoutId);
    }
  }
}
