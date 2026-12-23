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

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

interface GeminiPart {
  text?: string;
  thought?: boolean;
}

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: GeminiPart[];
    };
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
  };
}

export class GeminiCleanupProvider implements CleanupLLMProvider {
  readonly name = 'gemini';
  readonly model: string;
  private readonly apiKey: string;

  constructor(options: { apiKey: string; model?: string }) {
    this.apiKey = options.apiKey.trim();
    this.model = options.model?.trim() || 'gemini-3.1-flash-lite';
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  async cleanup(input: LlmCleanupInput): Promise<LlmCleanupOutput> {
    if (!this.isConfigured()) {
      throw new LlmError('GEMINI_API_KEY is not configured.', 'LLM_NOT_CONFIGURED');
    }

    const url = `${GEMINI_API_BASE}/${encodeURIComponent(this.model)}:generateContent`;
    const systemPrompt = input.systemPromptOverride ?? buildCleanupSystemPrompt(input);
    const generationConfig: Record<string, unknown> = {
      temperature: 0,
      // Keep reasoning depth minimal for lowest latency.
      thinkingConfig: {
        thinkingLevel: 'MINIMAL',
      },
    };
    if (input.expectJson) {
      generationConfig.responseMimeType = 'application/json';
    }

    const body = {
      systemInstruction: {
        parts: [{ text: systemPrompt }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: wrapTranscriptInput(input.rawTranscript) }],
        },
      ],
      generationConfig,
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), input.timeoutMs);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': this.apiKey,
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new LlmError(`Gemini cleanup returned HTTP ${response.status}.`, 'LLM_FAILED');
      }

      const data = (await response.json()) as GeminiResponse;
      const parts = data.candidates?.[0]?.content?.parts ?? [];
      const cleanedText = parts
        .filter((part) => !part.thought && typeof part.text === 'string')
        .map((part) => part.text ?? '')
        .join('')
        .trim();

      return {
        cleanedText,
        provider: this.name,
        model: this.model,
        usage: data.usageMetadata
          ? {
              inputTokens: data.usageMetadata.promptTokenCount,
              outputTokens: data.usageMetadata.candidatesTokenCount,
              thoughtTokens: data.usageMetadata.thoughtsTokenCount,
            }
          : undefined,
      };
    } catch (err) {
      if (err instanceof LlmError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new LlmError(
          `Gemini cleanup timed out after ${input.timeoutMs} ms.`,
          'LLM_TIMEOUT'
        );
      }
      throw new LlmError('Could not reach Gemini for cleanup.', 'LLM_FAILED');
    } finally {
      clearTimeout(timeoutId);
    }
  }
}
