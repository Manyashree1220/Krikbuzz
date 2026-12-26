import { AiRateLimiter } from '../../src/modules/ai/ai.rate-limiter';

describe('Shared AI Priority Rate Limiter — Unit Tests', () => {
  it('reserves interactive RPM slots exclusively for moderation and ask while enforcing global cap', () => {
    const limiter = new AiRateLimiter({
      maxRequestsPerMinute: 6,
      interactiveReservePerMinute: 2,
      windowMs: 60_000,
    });
    const t0 = 1_000_000;

    // Commentary can consume up to 4 slots (6 - 2 reserve)
    expect(limiter.tryAcquire('commentary', t0)).toBe(true);
    expect(limiter.tryAcquire('commentary', t0 + 1)).toBe(true);
    expect(limiter.tryAcquire('commentary', t0 + 2)).toBe(true);
    expect(limiter.tryAcquire('commentary', t0 + 3)).toBe(true);
    expect(limiter.tryAcquire('commentary', t0 + 4)).toBe(false);

    // Interactive moderation & ask can still consume the 2 reserved slots
    expect(limiter.tryAcquire('moderation', t0 + 5)).toBe(true);
    expect(limiter.tryAcquire('ask', t0 + 6)).toBe(true);

    // Global cap reached -> all priorities rejected until window slides
    expect(limiter.tryAcquire('moderation', t0 + 7)).toBe(false);
    expect(limiter.tryAcquire('ask', t0 + 8)).toBe(false);

    // After all prior timestamps fall outside the 60s window, budget resets cleanly
    expect(limiter.tryAcquire('commentary', t0 + 60_010)).toBe(true);
  });

  it('orders priority strictly: moderation > ask > commentary', () => {
    const list: ('commentary' | 'ask' | 'moderation')[] = ['commentary', 'moderation', 'ask'];
    list.sort(AiRateLimiter.comparePriority);
    expect(list).toEqual(['moderation', 'ask', 'commentary']);
  });
});
