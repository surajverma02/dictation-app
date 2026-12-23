import type { SpeechToTextProvider, SttInput, SttOutput } from '../interfaces';

/**
 * Deterministic local mock STT provider for automated tests and offline runs.
 */
export class MockSttProvider implements SpeechToTextProvider {
  readonly name = 'mock';
  readonly model = 'mock-stt-v1';
  private readonly transcript: string;
  private readonly delayMs: number;
  private readonly failuresBeforeSuccess: number;
  private callCount = 0;

  constructor(options?: {
    transcript?: string;
    delayMs?: number;
    failuresBeforeSuccess?: number;
  }) {
    this.transcript = options?.transcript ?? 'Mock transcript for automated test.';
    this.delayMs = options?.delayMs ?? 0;
    this.failuresBeforeSuccess = options?.failuresBeforeSuccess ?? 0;
  }

  isConfigured(): boolean {
    return true;
  }

  getCallCount(): number {
    return this.callCount;
  }

  async transcribe(_input: SttInput): Promise<SttOutput> {
    this.callCount += 1;
    if (this.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    }
    if (this.callCount <= this.failuresBeforeSuccess) {
      const { SttError } = await import('../interfaces');
      throw new SttError('Transient mock STT error.', {
        code: 'STT_FAILED',
        retryable: true,
        httpStatus: 502,
      });
    }
    return {
      transcript: this.transcript,
      provider: this.name,
      model: this.model,
    };
  }
}
