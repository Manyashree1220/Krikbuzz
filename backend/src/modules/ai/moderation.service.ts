import { z } from 'zod';
import { logger } from '../../config/logger';
import { AiBudgetService } from './ai.budget';
import { AiRateLimiter } from './ai.rate-limiter';
import { AiProvider, ModerationOutcome } from './ai.types';

const aiModerationJsonSchema = z.object({
  allowed: z.boolean(),
  reason: z.string().nullable().optional(),
  categories: z.array(z.string()).optional().default([]),
});

interface ModerationRule {
  category: string;
  pattern: RegExp;
}

const FALLBACK_RULES: ModerationRule[] = [
  {
    category: 'profanity',
    pattern: /\b(fuck|fucking|fucked|fucker|shit|bullshit|bitch|asshole|bastard|dickhead|motherfucker|cunt|slut|whore)\b/i,
  },
  {
    category: 'harassment_or_slur',
    pattern: /\b(idiot|moron|stupid\s+jerk|loser|retard|retarded|trash\s+human|scum|vermin|nigger|faggot|kike|chink)\b/i,
  },
  {
    category: 'threat_or_violence',
    pattern: /\b(kill\s+you|kill\s+yourself|kys|i\s+will\s+hurt\s+you|go\s+die|die\s+in\s+a\s+fire|bomb\s+the\s+stadium|shoot\s+them)\b/i,
  },
  {
    category: 'spam_or_scam',
    pattern: /\b(free\s+crypto|guaranteed\s+profit|click\s+here\s+to\s+claim|send\s+money\s+now)\b/i,
  },
];

/**
 * Ambiguous / obfuscated patterns that warrant failing CLOSED when the AI
 * moderation provider is unavailable, timed out, or quota-exhausted.
 */
const AMBIGUOUS_FAIL_CLOSED_PATTERNS: RegExp[] = [
  /f[\W_0-9]*[u*@#][\W_0-9]*c[\W_0-9]*k/i,
  /s[\W_0-9]*h[\W_0-9]*[i1!*@#][\W_0-9]*t/i,
  /b[\W_0-9]*[i1!*@#][\W_0-9]*t[\W_0-9]*c[\W_0-9]*h/i,
  /a[\W_0-9]*[\$s*][\W_0-9]*[\$s*][\W_0-9]*h[\W_0-9]*[o0*][\W_0-9]*l/i,
  /t[\W_0-9]*r[\W_0-9]*[a@*][\W_0-9]*s[\W_0-9]*h/i,
  /\b(shut\s+up|you\s+suck|go\s+to\s+hell|hate\s+you|worthless|pathetic|cheat|corrupt|die\b|kill\b|scam)\b/i,
  /https?:\/\//i,
];

/**
 * Unmistakably safe short cricket cheers that bypass Gemini to conserve
 * the zero-budget daily interactive AI quota.
 */
const DETERMINISTIC_SAFE_CHEER_PATTERN =
  /^(?:what a (?:six|four|shot|catch|ball|over|match|start|finish|delivery)!*|(?:great|nice|superb|awesome|brilliant|lovely|good) (?:shot|ball|bowling|batting|catch|over|match|start|finish|team|run|one|six|four)!*|(?:six|four|wicket|out|yes|yay|lets go|let's go|come on|go team|go mumbai|go bengaluru|well bowled|well played|good luck)!*)$/i;

export class ModerationService {
  constructor(
    private readonly aiProvider: AiProvider,
    private readonly rateLimiter?: AiRateLimiter,
    private readonly budgetService?: AiBudgetService,
  ) {}

  isClearlySafe(text: string): boolean {
    const trimmed = text.trim();
    return trimmed.length > 0 && trimmed.length <= 40 && DETERMINISTIC_SAFE_CHEER_PATTERN.test(trimmed);
  }

  isAmbiguous(text: string): boolean {
    return AMBIGUOUS_FAIL_CLOSED_PATTERNS.some((pattern) => pattern.test(text));
  }

  runFallbackRules(text: string): ModerationOutcome {
    const matchedCategories: string[] = [];

    for (const rule of FALLBACK_RULES) {
      if (rule.pattern.test(text)) {
        matchedCategories.push(rule.category);
      }
    }

    if (matchedCategories.length > 0) {
      return {
        allowed: false,
        reason: `Message rejected by moderation rules (${matchedCategories.join(', ')})`,
        provider: 'rule-fallback',
        fallbackUsed: true,
        flaggedCategories: matchedCategories,
      };
    }

    return {
      allowed: true,
      reason: null,
      provider: 'rule-fallback',
      fallbackUsed: true,
      flaggedCategories: [],
    };
  }

  private handleProviderUnavailable(text: string): ModerationOutcome {
    // Fail CLOSED for ambiguous, borderline, obfuscated, or URL-containing messages
    if (this.isAmbiguous(text)) {
      return {
        allowed: false,
        reason: 'Message held by fail-closed moderation while AI moderation is unavailable',
        provider: 'fail-closed-fallback',
        fallbackUsed: true,
        flaggedCategories: ['moderation_unavailable_ambiguous'],
      };
    }
    return this.runFallbackRules(text);
  }

  /**
   * Checks a chat message before persistence or broadcasting:
   * 1. Deterministic safety floor always runs first.
   * 2. Configured AI provider (Gemini) performs contextual moderation.
   * 3. On timeout / quota exhaustion / invalid response, obviously abusive and
   *    ambiguous/borderline messages FAIL CLOSED (HTTP 422), while unmistakably
   *    benign cricket cheers remain allowed under rule-fallback.
   */
  async moderate(text: string): Promise<ModerationOutcome> {
    // 1. Deterministic abuse floor (0 Gemini calls)
    const fallbackOutcome = this.runFallbackRules(text);
    if (!fallbackOutcome.allowed) {
      return fallbackOutcome;
    }

    // 2. Deterministic clearly-safe cricket cheer fast-path (0 Gemini calls)
    if (this.isClearlySafe(text)) {
      return {
        allowed: true,
        reason: null,
        provider: 'rule-safe-fastpath',
        fallbackUsed: false,
        flaggedCategories: [],
      };
    }

    if (!this.aiProvider.isConfigured()) {
      return fallbackOutcome;
    }

    // 3. Per-minute rate limit check first so rejected calls do not consume daily quota
    if (this.rateLimiter && !this.rateLimiter.tryAcquire('moderation')) {
      logger.warn('Shared AI rate limit exhausted for moderation; applying safe fallback');
      return this.handleProviderUnavailable(text);
    }

    // 4. Persistent circuit breaker & daily interactive budget (instant fallback, no 10s stall)
    if (this.budgetService) {
      const budget = await this.budgetService.tryConsume('moderation');
      if (!budget.allowed) {
        logger.debug(
          { reason: budget.reason, circuitReason: budget.circuitReason },
          'Skipping Gemini moderation due to daily budget or open circuit; applying safe fallback',
        );
        return this.handleProviderUnavailable(text);
      }
    }

    try {
      const response = await this.aiProvider.complete({
        systemPrompt: [
          'You are a strict chat moderation classifier for a live cricket fan room.',
          'Respond ONLY with raw JSON matching: {"allowed": boolean, "reason": string|null, "categories": string[]}.',
          'Block profanity, obfuscated profanity, slurs, harassment, hate speech, threats, violence, and scams.',
          'Allow normal enthusiastic cricket banter (e.g. "What a six!", "Great bowling!").',
        ].join(' '),
        userPrompt: `Classify this fan chat message:\n${JSON.stringify(text)}`,
        maxTokens: 120,
        temperature: 0,
      });

      if (this.budgetService) {
        await this.budgetService.recordSuccess();
      }

      const cleaned = response.content.replace(/^```json\s*|\s*```$/gi, '').trim();
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(cleaned);
      } catch {
        logger.warn(
          { provider: response.provider },
          'AI moderation returned non-JSON output; applying safe fallback',
        );
        return this.handleProviderUnavailable(text);
      }

      const parsed = aiModerationJsonSchema.safeParse(parsedJson);
      if (!parsed.success) {
        logger.warn(
          { provider: response.provider },
          'AI moderation returned invalid schema; applying safe fallback',
        );
        return this.handleProviderUnavailable(text);
      }

      return {
        allowed: parsed.data.allowed,
        reason: parsed.data.allowed
          ? null
          : parsed.data.reason || 'Message flagged as abusive by AI moderation',
        provider: `${response.provider}:${response.model}`,
        fallbackUsed: false,
        flaggedCategories: parsed.data.categories,
      };
    } catch (error) {
      if (this.budgetService) {
        await this.budgetService.recordFailure(error);
      }
      logger.warn(
        { err: error instanceof Error ? error.message : String(error) },
        'AI moderation unavailable or timed out; applying safe fail-closed/rule fallback',
      );
      return this.handleProviderUnavailable(text);
    }
  }
}
