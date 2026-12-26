import { GoogleGenAI } from '@google/genai';
import { logger } from '../../config/logger';
import { AiProviderError, redactSecrets } from './ai.errors';
import { AiProvider, AiProviderStatus, ChatCompletionOptions, ChatCompletionResult } from './ai.types';

export interface GeminiClientLike {
  models: {
    generateContent(params: {
      model: string;
      contents: string;
      config?: {
        systemInstruction?: string;
        maxOutputTokens?: number;
        temperature?: number;
      };
    }): Promise<{ text?: string }>;
  };
}

export interface GeminiProviderConfig {
  apiKey: string;
  model: string;
  timeoutMs: number;
  maxRetries: number;
  client?: GeminiClientLike;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractStatusCode(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') {
    return undefined;
  }
  const candidate = error as { status?: number; statusCode?: number; code?: number };
  if (typeof candidate.status === 'number') return candidate.status;
  if (typeof candidate.statusCode === 'number') return candidate.statusCode;
  if (typeof candidate.code === 'number') return candidate.code;
  return undefined;
}

export function parseRetryAfterMs(message: string): number | undefined {
  // Format 1: retryDelay: "69643s"
  const delaySecMatch = message.match(/retryDelay["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)s/i);
  if (delaySecMatch) {
    const secs = Number(delaySecMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      return Math.ceil(secs * 1000);
    }
  }
  // Format 2: "Please retry in 19h21m21.247s" / "Please retry in 45s"
  const humanMatch = message.match(
    /please retry in\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?/i,
  );
  if (humanMatch && (humanMatch[1] || humanMatch[2] || humanMatch[3])) {
    const h = Number(humanMatch[1] ?? 0);
    const m = Number(humanMatch[2] ?? 0);
    const s = Number(humanMatch[3] ?? 0);
    const totalMs = Math.ceil((h * 3600 + m * 60 + s) * 1000);
    if (totalMs > 0) {
      return totalMs;
    }
  }
  return undefined;
}

export function normalizeGeminiError(error: unknown, apiKey: string): AiProviderError {
  if (error instanceof AiProviderError) {
    return error;
  }

  const rawMessage = error instanceof Error ? error.message : String(error);
  const safeMessage = redactSecrets(rawMessage, [apiKey]);
  const lower = safeMessage.toLowerCase();
  const statusCode = extractStatusCode(error);

  if (
    statusCode === 401 ||
    statusCode === 403 ||
    lower.includes('api key not valid') ||
    lower.includes('api_key_invalid') ||
    lower.includes('permission denied') ||
    lower.includes('unauthenticated')
  ) {
    return new AiProviderError('AUTH_ERROR', `Gemini authentication failed: ${safeMessage}`, {
      retryable: false,
      statusCode: statusCode ?? 401,
    });
  }

  if (statusCode === 429 || lower.includes('resource_exhausted') || lower.includes('rate limit')) {
    const retryAfterMs = parseRetryAfterMs(safeMessage);
    const hasDailyIndicator =
      lower.includes('perday') ||
      lower.includes('per day') ||
      lower.includes('requestsperday') ||
      lower.includes('daily') ||
      lower.includes('billing') ||
      (retryAfterMs !== undefined && retryAfterMs >= 300_000);
    const hasPerMinuteIndicator =
      lower.includes('per minute') ||
      lower.includes('perminute') ||
      lower.includes('requestsperminute');

    if (hasDailyIndicator || (!hasPerMinuteIndicator && lower.includes('quota') && lower.includes('exceeded'))) {
      return new AiProviderError('QUOTA_EXHAUSTED', `Gemini daily quota exhausted: ${safeMessage}`, {
        retryable: false,
        statusCode: 429,
        ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
      });
    }
    return new AiProviderError('RATE_LIMITED', `Gemini rate limit exceeded: ${safeMessage}`, {
      retryable: true,
      statusCode: 429,
      ...(retryAfterMs !== undefined ? { retryAfterMs } : {}),
    });
  }

  if (statusCode === 404 || lower.includes('not found') || lower.includes('unsupported model')) {
    return new AiProviderError('MODEL_ERROR', `Gemini model unavailable: ${safeMessage}`, {
      retryable: false,
      statusCode: statusCode ?? 404,
    });
  }

  if (lower.includes('timed out') || lower.includes('timeout') || lower.includes('abort')) {
    return new AiProviderError('TIMEOUT', `Gemini request timed out: ${safeMessage}`, {
      retryable: true,
    });
  }

  if (statusCode !== undefined && statusCode >= 400 && statusCode < 500) {
    return new AiProviderError('PROVIDER_ERROR', `Gemini client error (${statusCode}): ${safeMessage}`, {
      retryable: false,
      statusCode,
    });
  }

  return new AiProviderError('PROVIDER_ERROR', `Gemini provider error: ${safeMessage}`, {
    retryable: true,
    statusCode,
  });
}

export class GeminiProvider implements AiProvider {
  private readonly client: GeminiClientLike | null;

  constructor(private readonly config: GeminiProviderConfig) {
    const trimmedKey = config.apiKey.trim();
    if (config.client) {
      this.client = config.client;
    } else if (trimmedKey.length > 0) {
      this.client = new GoogleGenAI({ apiKey: trimmedKey }) as unknown as GeminiClientLike;
    } else {
      this.client = null;
    }
  }

  isConfigured(): boolean {
    return Boolean(this.client && this.config.apiKey.trim().length > 0);
  }

  getStatus(): AiProviderStatus {
    return {
      provider: 'gemini',
      model: this.config.model,
      configured: this.isConfigured(),
      baseUrl: 'https://generativelanguage.googleapis.com',
    };
  }

  private async runWithTimeout<T>(promise: Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<T>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(
              new AiProviderError(
                'TIMEOUT',
                `Gemini request timed out after ${this.config.timeoutMs}ms`,
                { retryable: true },
              ),
            );
          }, this.config.timeoutMs);
        }),
      ]);
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
    }
  }

  async complete(options: ChatCompletionOptions): Promise<ChatCompletionResult> {
    if (!this.client || !this.isConfigured()) {
      throw new AiProviderError('AUTH_ERROR', 'GEMINI_API_KEY is not configured', {
        retryable: false,
      });
    }

    const totalAttempts = Math.max(1, this.config.maxRetries + 1);
    let lastError: AiProviderError = new AiProviderError('PROVIDER_ERROR', 'Unknown Gemini error', {
      retryable: false,
    });

    for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
      try {
        const response = await this.runWithTimeout(
          this.client.models.generateContent({
            model: this.config.model,
            contents: options.userPrompt,
            config: {
              systemInstruction: options.systemPrompt,
              maxOutputTokens: options.maxTokens ?? 120,
              temperature: options.temperature ?? 0.3,
            },
          }),
        );

        const text = typeof response?.text === 'string' ? response.text.trim() : '';
        if (!text) {
          throw new AiProviderError(
            'INVALID_RESPONSE',
            'Gemini returned an empty or malformed response',
            { retryable: true },
          );
        }

        return {
          content: text,
          provider: 'gemini',
          model: this.config.model,
        };
      } catch (error) {
        lastError = normalizeGeminiError(error, this.config.apiKey);

        logger.warn(
          {
            provider: 'gemini',
            model: this.config.model,
            code: lastError.code,
            statusCode: lastError.statusCode,
            attempt,
            totalAttempts,
            retryable: lastError.retryable,
            err: lastError.message,
          },
          'Gemini generation attempt failed',
        );

        if (!lastError.retryable || attempt === totalAttempts) {
          throw lastError;
        }

        const baseBackoff = lastError.code === 'RATE_LIMITED' ? 1000 : 250;
        const backoffMs = Math.min(4000, baseBackoff * Math.pow(2, attempt - 1));
        await sleep(backoffMs);
      }
    }

    throw lastError;
  }
}
