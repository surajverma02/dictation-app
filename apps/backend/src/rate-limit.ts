const WINDOW_MS = 60_000;
const TOKEN_PATTERN = /^[a-zA-Z0-9_-]{16,128}$/;

export function isValidInstallToken(token: string | undefined): token is string {
  return typeof token === 'string' && TOKEN_PATTERN.test(token);
}

/**
 * Simple in-memory sliding-window rate limiter keyed by per-install token.
 */
export class InstallRateLimiter {
  private readonly maxPerMinute: number;
  private readonly hits = new Map<string, number[]>();

  constructor(maxPerMinute: number) {
    this.maxPerMinute = maxPerMinute;
  }

  check(token: string, nowMs: number = Date.now()): { allowed: boolean; retryAfterSec: number } {
    const cutoff = nowMs - WINDOW_MS;
    const recent = (this.hits.get(token) ?? []).filter((t) => t > cutoff);

    if (recent.length >= this.maxPerMinute) {
      const oldest = recent[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + WINDOW_MS - nowMs) / 1000));
      this.hits.set(token, recent);
      return { allowed: false, retryAfterSec };
    }

    recent.push(nowMs);
    this.hits.set(token, recent);
    return { allowed: true, retryAfterSec: 0 };
  }
}
