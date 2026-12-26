import { AiProviderError, redactSecrets } from '../../src/modules/ai/ai.errors';
import { createAiProviderFromEnv } from '../../src/modules/ai/ai.provider';
import { sanitizeCommentaryLine } from '../../src/modules/ai/commentary.worker';
import { GeminiClientLike, GeminiProvider } from '../../src/modules/ai/gemini.provider';
import { ModerationService } from '../../src/modules/ai/moderation.service';

describe('GeminiProvider, Error Normalization & Fail-Closed Moderation — Unit Tests', () => {
  const fakeKey = 'AQ.test_fake_secret_key_for_unit_tests_123456';

  it('returns UnconfiguredAiProvider when GEMINI_API_KEY is missing', () => {
    const provider = createAiProviderFromEnv({
      AI_PROVIDER: 'gemini',
      GEMINI_API_KEY: '',
      GEMINI_MODEL: 'gemini-3.5-flash-lite',
      AI_BASE_URL: 'https://api.openai.com/v1',
      AI_API_KEY: '',
      AI_MODEL: 'gpt-4o-mini',
      AI_TIMEOUT_MS: 10000,
      AI_MAX_RETRIES: 1,
    });

    expect(provider.isConfigured()).toBe(false);
    expect(provider.getStatus()).toEqual({
      provider: 'none',
      model: null,
      configured: false,
      baseUrl: null,
    });
  });

  it('initializes GeminiProvider and returns validated text from mock SDK client', async () => {
    const mockClient: GeminiClientLike = {
      models: {
        generateContent: jest.fn().mockResolvedValue({
          text: '  FOUR! Screaming drive through the covers!  ',
        }),
      },
    };

    const provider = new GeminiProvider({
      apiKey: fakeKey,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 5000,
      maxRetries: 1,
      client: mockClient,
    });

    expect(provider.isConfigured()).toBe(true);
    expect(provider.getStatus().provider).toBe('gemini');
    expect(provider.getStatus().model).toBe('gemini-3.5-flash-lite');

    const res = await provider.complete({
      systemPrompt: 'Commentate concisely.',
      userPrompt: '{"runs":4}',
      maxTokens: 60,
    });

    expect(res).toEqual({
      content: 'FOUR! Screaming drive through the covers!',
      provider: 'gemini',
      model: 'gemini-3.5-flash-lite',
    });
    expect(mockClient.models.generateContent).toHaveBeenCalledTimes(1);
  });

  it('normalizes invalid API key errors as non-retryable AUTH_ERROR and redacts secrets', async () => {
    const mockClient: GeminiClientLike = {
      models: {
        generateContent: jest.fn().mockRejectedValue(
          Object.assign(new Error(`API key not valid: ${fakeKey}`), { status: 401 }),
        ),
      },
    };

    const provider = new GeminiProvider({
      apiKey: fakeKey,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 5000,
      maxRetries: 2,
      client: mockClient,
    });

    await expect(
      provider.complete({ systemPrompt: 'test', userPrompt: 'test' }),
    ).rejects.toMatchObject({
      name: 'AiProviderError',
      code: 'AUTH_ERROR',
      retryable: false,
    });

    try {
      await provider.complete({ systemPrompt: 'test', userPrompt: 'test' });
    } catch (error) {
      expect((error as Error).message).not.toContain(fakeKey);
      expect((error as Error).message).toContain('[REDACTED]');
    }
    // Must not retry non-retryable auth failures
    expect(mockClient.models.generateContent).toHaveBeenCalledTimes(2);
  });

  it('enforces timeout and classifies TIMEOUT error cleanly', async () => {
    const mockClient: GeminiClientLike = {
      models: {
        generateContent: jest.fn().mockImplementation(
          () => new Promise((resolve) => setTimeout(() => resolve({ text: 'too late' }), 300)),
        ),
      },
    };

    const provider = new GeminiProvider({
      apiKey: fakeKey,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 50,
      maxRetries: 0,
      client: mockClient,
    });

    await expect(
      provider.complete({ systemPrompt: 'test', userPrompt: 'test' }),
    ).rejects.toMatchObject({
      name: 'AiProviderError',
      code: 'TIMEOUT',
      retryable: true,
    });
  });

  it('retries HTTP 429 rate-limit errors and succeeds on subsequent attempt', async () => {
    const generateContent = jest
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('Too Many Requests'), { status: 429 }))
      .mockResolvedValueOnce({ text: 'Recovered commentary line.' });

    const provider = new GeminiProvider({
      apiKey: fakeKey,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 5000,
      maxRetries: 2,
      client: { models: { generateContent } },
    });

    const result = await provider.complete({ systemPrompt: 'test', userPrompt: 'test' });
    expect(result.content).toBe('Recovered commentary line.');
    expect(generateContent).toHaveBeenCalledTimes(2);
  });

  it('classifies daily quota exhaustion as non-retryable QUOTA_EXHAUSTED', async () => {
    const mockClient: GeminiClientLike = {
      models: {
        generateContent: jest.fn().mockRejectedValue(
          Object.assign(new Error('RESOURCE_EXHAUSTED: daily quota exceeded'), { status: 429 }),
        ),
      },
    };

    const provider = new GeminiProvider({
      apiKey: fakeKey,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 5000,
      maxRetries: 2,
      client: mockClient,
    });

    await expect(
      provider.complete({ systemPrompt: 'test', userPrompt: 'test' }),
    ).rejects.toMatchObject({
      code: 'QUOTA_EXHAUSTED',
      retryable: false,
    });
    expect(mockClient.models.generateContent).toHaveBeenCalledTimes(1);
  });

  it('fails closed for ambiguous/obfuscated messages when moderation provider fails, while allowing benign cheers', async () => {
    const failingProvider = new GeminiProvider({
      apiKey: fakeKey,
      model: 'gemini-3.5-flash-lite',
      timeoutMs: 5000,
      maxRetries: 0,
      client: {
        models: {
          generateContent: jest.fn().mockRejectedValue(
            new AiProviderError('QUOTA_EXHAUSTED', 'quota exhausted', { retryable: false }),
          ),
        },
      },
    });

    const moderation = new ModerationService(failingProvider);

    // Ambiguous/obfuscated content MUST fail closed
    const obfuscated = await moderation.moderate('You are complete tr@sh and f*ck off');
    expect(obfuscated.allowed).toBe(false);
    expect(obfuscated.fallbackUsed).toBe(true);
    expect(obfuscated.provider).toBe('fail-closed-fallback');

    const borderline = await moderation.moderate('shut up you suck');
    expect(borderline.allowed).toBe(false);
    expect(borderline.provider).toBe('fail-closed-fallback');

    // Benign cricket cheer allowed with explicit fallback marker
    const clean = await moderation.moderate('What a magnificent cover drive!');
    expect(clean.allowed).toBe(true);
    expect(clean.fallbackUsed).toBe(true);
    expect(clean.provider).toBe('rule-fallback');
  });

  it('preserves cricket player initials when sanitizing commentary to one sentence', () => {
    const raw =
      'M. Siraj bowls a sharp bouncer to R. Sharma for a dot ball! What a contest out there.';
    expect(sanitizeCommentaryLine(raw)).toBe(
      'M. Siraj bowls a sharp bouncer to R. Sharma for a dot ball!',
    );
  });

  it('redacts key-like secrets in strings', () => {
    const leaked = `Failed calling with AQ.fake_synthetic_test_token_1234567890abcdefghij and AIzaSyD1234567890abcdefghij`;
    const redacted = redactSecrets(leaked);
    expect(redacted).not.toContain('AQ.fake_');
    expect(redacted).not.toContain('AIzaSy');
    expect(redacted).toContain('[REDACTED]');
  });
});
