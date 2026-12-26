export type AiErrorCode =
  | 'AUTH_ERROR'
  | 'RATE_LIMITED'
  | 'QUOTA_EXHAUSTED'
  | 'TIMEOUT'
  | 'INVALID_RESPONSE'
  | 'MODEL_ERROR'
  | 'PROVIDER_ERROR';

export class AiProviderError extends Error {
  public readonly code: AiErrorCode;
  public readonly retryable: boolean;
  public readonly statusCode?: number;
  public readonly retryAfterMs?: number;

  constructor(
    code: AiErrorCode,
    message: string,
    options: { retryable: boolean; statusCode?: number; retryAfterMs?: number } = {
      retryable: false,
    },
  ) {
    super(message);
    this.name = 'AiProviderError';
    this.code = code;
    this.retryable = options.retryable;
    this.statusCode = options.statusCode;
    this.retryAfterMs = options.retryAfterMs;
    Error.captureStackTrace(this, new.target);
  }
}

/**
 * Strips anything resembling API keys or bearer tokens from error strings
 * before logging or persisting in commentary_jobs.last_error.
 */
export function redactSecrets(input: string, knownSecrets: string[] = []): string {
  let output = input;
  for (const secret of knownSecrets) {
    const trimmed = secret.trim();
    if (trimmed.length >= 6) {
      output = output.split(trimmed).join('[REDACTED]');
    }
  }
  return output
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]')
    .replace(/AQ\.[0-9A-Za-z._-]{20,}/g, '[REDACTED]')
    .replace(/sk-[0-9A-Za-z_-]{16,}/g, '[REDACTED]')
    .replace(/Bearer\s+[0-9A-Za-z._-]+/gi, 'Bearer [REDACTED]');
}
