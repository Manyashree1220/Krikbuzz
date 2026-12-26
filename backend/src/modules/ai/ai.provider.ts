import { z } from 'zod';
import { logger } from '../../config/logger';
import { AiProvider, AiProviderStatus, ChatCompletionOptions, ChatCompletionResult } from './ai.types';
import { GeminiProvider } from './gemini.provider';

const openAiResponseSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().min(1),
        }),
      }),
    )
    .min(1),
});

export interface OpenAiProviderConfig {
  providerName: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs: number;
  maxRetries: number;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class UnconfiguredAiProvider implements AiProvider {
  constructor(private readonly reason = 'No valid AI API key configured') {}

  isConfigured(): boolean {
    return false;
  }

  getStatus(): AiProviderStatus {
    return {
      provider: 'none',
      model: null,
      configured: false,
      baseUrl: null,
    };
  }

  async complete(_options: ChatCompletionOptions): Promise<ChatCompletionResult> {
    throw new Error(`AI provider is not configured: ${this.reason}`);
  }
}

export class OpenAiCompatibleProvider implements AiProvider {
  private readonly endpoint: string;

  constructor(private readonly config: OpenAiProviderConfig) {
    const normalizedBase = config.baseUrl.replace(/\/+$/, '');
    this.endpoint = `${normalizedBase}/chat/completions`;
  }

  isConfigured(): boolean {
    return Boolean(this.config.apiKey && this.config.apiKey.trim().length > 0);
  }

  getStatus(): AiProviderStatus {
    return {
      provider: this.config.providerName,
      model: this.config.model,
      configured: this.isConfigured(),
      baseUrl: this.config.baseUrl,
    };
  }

  async complete(options: ChatCompletionOptions): Promise<ChatCompletionResult> {
    if (!this.isConfigured()) {
      throw new Error('AI provider API key is missing');
    }

    const totalAttempts = Math.max(1, this.config.maxRetries + 1);
    let lastError: Error = new Error('Unknown AI provider error');

    for (let attempt = 1; attempt <= totalAttempts; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), this.config.timeoutMs);

      try {
        const response = await fetch(this.endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.config.apiKey}`,
          },
          body: JSON.stringify({
            model: this.config.model,
            messages: [
              { role: 'system', content: options.systemPrompt },
              { role: 'user', content: options.userPrompt },
            ],
            max_tokens: options.maxTokens ?? 120,
            temperature: options.temperature ?? 0.3,
          }),
          signal: controller.signal,
        });

        clearTimeout(timeout);

        if (!response.ok) {
          const safeErrorText = `AI provider HTTP ${response.status}`;
          lastError = new Error(safeErrorText);

          logger.warn(
            {
              provider: this.config.providerName,
              model: this.config.model,
              status: response.status,
              attempt,
              totalAttempts,
            },
            'AI provider returned non-OK response',
          );

          if (!isRetryableStatus(response.status) || attempt === totalAttempts) {
            throw lastError;
          }

          await sleep(Math.min(2000, 150 * Math.pow(2, attempt - 1)));
          continue;
        }

        const rawJson: unknown = await response.json();
        const parsed = openAiResponseSchema.safeParse(rawJson);

        if (!parsed.success) {
          throw new Error('AI provider response failed schema validation');
        }

        return {
          content: parsed.data.choices[0].message.content.trim(),
          provider: this.config.providerName,
          model: this.config.model,
        };
      } catch (error) {
        clearTimeout(timeout);
        const isAbort = error instanceof Error && error.name === 'AbortError';
        lastError = isAbort
          ? new Error(`AI provider request timed out after ${this.config.timeoutMs}ms`)
          : error instanceof Error
            ? error
            : new Error(String(error));

        logger.warn(
          {
            provider: this.config.providerName,
            model: this.config.model,
            attempt,
            totalAttempts,
            err: lastError.message,
          },
          'AI provider request failed',
        );

        if (/AI provider HTTP 4(?!29)\d\d/.test(lastError.message)) {
          throw lastError;
        }
        if (attempt === totalAttempts) {
          throw lastError;
        }
        await sleep(Math.min(2000, 150 * Math.pow(2, attempt - 1)));
      }
    }

    throw lastError;
  }
}

export function createAiProviderFromEnv(config: {
  AI_PROVIDER: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  AI_BASE_URL: string;
  AI_API_KEY: string;
  AI_MODEL: string;
  AI_TIMEOUT_MS: number;
  AI_MAX_RETRIES: number;
}): AiProvider {
  const provider = config.AI_PROVIDER.trim().toLowerCase();

  if (provider === 'gemini') {
    const geminiKey = (config.GEMINI_API_KEY ?? '').trim();
    if (!geminiKey) {
      return new UnconfiguredAiProvider('GEMINI_API_KEY is empty');
    }
    return new GeminiProvider({
      apiKey: geminiKey,
      model: (config.GEMINI_MODEL ?? '').trim() || 'gemini-3.5-flash-lite',
      timeoutMs: config.AI_TIMEOUT_MS,
      maxRetries: config.AI_MAX_RETRIES,
    });
  }

  const openAiKey = config.AI_API_KEY.trim();
  if (!provider || provider === 'none' || !openAiKey) {
    return new UnconfiguredAiProvider(
      !openAiKey ? 'AI_API_KEY is empty' : `AI_PROVIDER=${provider}`,
    );
  }

  return new OpenAiCompatibleProvider({
    providerName: provider,
    baseUrl: config.AI_BASE_URL.trim() || 'https://api.openai.com/v1',
    apiKey: openAiKey,
    model: config.AI_MODEL.trim() || 'gpt-4o-mini',
    timeoutMs: config.AI_TIMEOUT_MS,
    maxRetries: config.AI_MAX_RETRIES,
  });
}
