import {
  LlmError,
  type CleanupLLMProvider,
  type LlmCleanupInput,
  type LlmCleanupOutput,
} from '../interfaces';

/**
 * Deterministic mock cleanup provider for automated tests & offline benchmarks.
 */
export class MockCleanupProvider implements CleanupLLMProvider {
  readonly name = 'mock';
  readonly model = 'mock-llm-v1';
  private readonly mode: 'ok' | 'timeout' | 'error' | 'empty' | 'bloated';
  private readonly delayMs: number;
  private readonly customOutput?: string;

  constructor(options?: {
    mode?: 'ok' | 'timeout' | 'error' | 'empty' | 'bloated';
    delayMs?: number;
    customOutput?: string;
  }) {
    this.mode = options?.mode ?? 'ok';
    this.delayMs = options?.delayMs ?? 0;
    this.customOutput = options?.customOutput;
  }

  isConfigured(): boolean {
    return true;
  }

  async cleanup(input: LlmCleanupInput): Promise<LlmCleanupOutput> {
    if (this.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    }

    if (this.mode === 'timeout') {
      throw new LlmError('Mock cleanup timeout.', 'LLM_TIMEOUT');
    }
    if (this.mode === 'error') {
      throw new LlmError('Mock cleanup failure.', 'LLM_FAILED');
    }
    if (this.mode === 'empty') {
      return { cleanedText: '', provider: this.name, model: this.model };
    }
    if (this.mode === 'bloated') {
      return {
        cleanedText: 'Sure! Here is a long essay explaining everything: '.repeat(12),
        provider: this.name,
        model: this.model,
      };
    }

    if (this.customOutput !== undefined) {
      return {
        cleanedText: this.customOutput,
        provider: this.name,
        model: this.model,
      };
    }

    // Simple deterministic cleanup: strip "um"/"uh" fillers & capitalize.
    const stripped = input.rawTranscript
      .replace(/\b(um|uh|ah)\b,?\s*/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    const cleaned =
      stripped.length > 0
        ? stripped.charAt(0).toUpperCase() + stripped.slice(1).replace(/([^.!?])$/, '$1.')
        : '';

    return {
      cleanedText: cleaned,
      provider: this.name,
      model: this.model,
    };
  }
}
