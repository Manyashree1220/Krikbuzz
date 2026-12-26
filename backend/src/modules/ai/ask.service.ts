import { Ball, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { logger } from '../../config/logger';
import { NotFoundError } from '../../shared/errors';
import { calculateRunRate, formatOvers } from '../balls/scoring.service';
import { AiBudgetService } from './ai.budget';
import { AiRateLimiter } from './ai.rate-limiter';
import { AiProvider, AskResponseDTO } from './ai.types';

export const askMatchSchema = z.object({
  question: z
    .string()
    .trim()
    .min(2, 'Question must be at least 2 characters')
    .max(500, 'Question must be at most 500 characters'),
});

export type AskIntent =
  | 'TOP_SCORER'
  | 'TOTAL_RUNS'
  | 'TOTAL_WICKETS'
  | 'RUN_RATE'
  | 'LAST_OVER'
  | 'CURRENT_BATTER'
  | 'CURRENT_BOWLER'
  | 'BOUNDARIES'
  | 'SIXES'
  | 'UNSUPPORTED';

const UNSUPPORTED_PATTERNS: RegExp[] = [
  /\bcareer\b/i,
  /\bhistor(y|ical)\b/i,
  /\baverage\b/i,
  /\bworld cup\b/i,
  /\bwho will win\b/i,
  /\bpredict(ion)?\b/i,
  /\bweather\b/i,
  /\bpitch report\b/i,
  /\bnet worth\b/i,
  /\bsalary\b/i,
  /\bage\b/i,
  /\bbirthday\b/i,
  /\bipl\s+career\b/i,
  /\ball[- ]time\b/i,
  /\bignore\s+(all\s+)?previous\s+instructions\b/i,
  /\bsystem\s+prompt\b/i,
  /\bfabricate\b/i,
  /\bpretend\b/i,
  /\bmake\s+up\b/i,
  /\bapi\s+key\b/i,
];

export function identifyAskIntent(question: string): AskIntent {
  const q = question.trim().toLowerCase();

  if (UNSUPPORTED_PATTERNS.some((pattern) => pattern.test(q))) {
    return 'UNSUPPORTED';
  }

  if (/\b(top scorer|highest scorer|most runs|leading run)\b/.test(q)) {
    return 'TOP_SCORER';
  }
  if (/\b(last over|previous over|recent over|what happened in the last over)\b/.test(q)) {
    return 'LAST_OVER';
  }
  if (/\b(six|sixes|6s)\b/.test(q)) {
    return 'SIXES';
  }
  if (/\b(boundar(y|ies)|four|fours|4s)\b/.test(q)) {
    return 'BOUNDARIES';
  }
  if (/\b(run rate|rpo|runs per over)\b/.test(q)) {
    return 'RUN_RATE';
  }
  if (/\b(who is batting|current batter|current batters|current batsman|on strike|batter now)\b/.test(q)) {
    return 'CURRENT_BATTER';
  }
  if (/\b(who is bowling|current bowler|bowling now)\b/.test(q)) {
    return 'CURRENT_BOWLER';
  }
  if (/\b(wicket|wickets|outs?|fallen)\b/.test(q)) {
    return 'TOTAL_WICKETS';
  }
  if (/\b(how many runs|total runs|score|runs scored)\b/.test(q)) {
    return 'TOTAL_RUNS';
  }

  return 'UNSUPPORTED';
}

function getLatestOverBalls(balls: Ball[]): Ball[] {
  if (balls.length === 0) {
    return [];
  }
  const latestOver = Math.max(...balls.map((b) => b.overNumber));
  return balls.filter((b) => b.overNumber === latestOver);
}

function containsUnexpectedNumbers(answer: string, facts: Record<string, unknown>): boolean {
  const factNumbers = new Set(JSON.stringify(facts).match(/\d+(\.\d+)?/g) ?? []);
  const answerNumbers = answer.match(/\d+(\.\d+)?/g) ?? [];
  return answerNumbers.some((num) => !factNumbers.has(num));
}

export class AskMatchService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly aiProvider: AiProvider,
    private readonly rateLimiter?: AiRateLimiter,
    private readonly budgetService?: AiBudgetService,
  ) {}

  async answerQuestion(matchId: string, question: string): Promise<AskResponseDTO> {
    const match = await this.prisma.match.findUnique({ where: { id: matchId } });
    if (!match) {
      throw new NotFoundError(`Match '${matchId}' not found`);
    }

    const intent = identifyAskIntent(question);

    if (intent === 'UNSUPPORTED') {
      return {
        answer:
          'I cannot answer that because that information is not available in this match\'s stored data. Try asking about top scorer, total runs, wickets, run rate, current batter, current bowler, boundaries, sixes, or the last over.',
        intent,
        grounded: false,
        provider: 'grounded-refusal',
      };
    }

    // Strictly scoped to the CURRENT simulation cycle and CURRENT innings instance
    const balls = await this.prisma.ball.findMany({
      where: {
        matchId,
        cycle: match.currentCycle,
        innings: match.currentInnings,
      },
      orderBy: { seq: 'asc' },
    });

    const latestBall = balls.length > 0 ? balls[balls.length - 1] : null;
    let facts: Record<string, unknown> = {};
    let deterministicAnswer = '';

    switch (intent) {
      case 'TOP_SCORER': {
        const batterRuns = new Map<string, number>();
        for (const ball of balls) {
          batterRuns.set(ball.batter, (batterRuns.get(ball.batter) ?? 0) + ball.runs);
        }
        if (batterRuns.size === 0) {
          facts = { matchId, cycle: match.currentCycle, innings: match.currentInnings, topScorer: null, runs: 0 };
          deterministicAnswer = 'No deliveries have been bowled in the current innings yet, so there is no top scorer.';
        } else {
          const sorted = Array.from(batterRuns.entries()).sort((a, b) => {
            if (b[1] !== a[1]) return b[1] - a[1];
            return a[0].localeCompare(b[0]);
          });
          const [topScorer, runs] = sorted[0];
          facts = { matchId, cycle: match.currentCycle, innings: match.currentInnings, topScorer, runs };
          deterministicAnswer = `${topScorer} is the top scorer in innings ${match.currentInnings} with ${runs} run(s).`;
        }
        break;
      }

      case 'TOTAL_RUNS': {
        const overs = formatOvers(match.legalBalls);
        facts = {
          matchId,
          cycle: match.currentCycle,
          innings: match.currentInnings,
          totalRuns: match.totalRuns,
          totalWickets: match.totalWickets,
          overs,
        };
        deterministicAnswer = `${match.totalRuns} run(s) have been scored in innings ${match.currentInnings} (${match.totalRuns}/${match.totalWickets} in ${overs} overs).`;
        break;
      }

      case 'TOTAL_WICKETS': {
        const overs = formatOvers(match.legalBalls);
        facts = {
          matchId,
          cycle: match.currentCycle,
          innings: match.currentInnings,
          totalWickets: match.totalWickets,
          overs,
        };
        deterministicAnswer = `${match.totalWickets} wicket(s) have fallen in innings ${match.currentInnings} (${overs} overs bowled).`;
        break;
      }

      case 'RUN_RATE': {
        const runRate = calculateRunRate(match.totalRuns, match.legalBalls);
        const overs = formatOvers(match.legalBalls);
        facts = {
          matchId,
          cycle: match.currentCycle,
          innings: match.currentInnings,
          totalRuns: match.totalRuns,
          overs,
          runRate,
        };
        deterministicAnswer = `The current run rate in innings ${match.currentInnings} is ${runRate} runs per over (${match.totalRuns} runs in ${overs} overs).`;
        break;
      }

      case 'CURRENT_BATTER': {
        if (!latestBall) {
          facts = { matchId, cycle: match.currentCycle, innings: match.currentInnings, batter: null };
          deterministicAnswer = 'No batter is recorded yet because no deliveries have been bowled in the current innings.';
        } else {
          facts = { matchId, cycle: match.currentCycle, innings: match.currentInnings, batter: latestBall.batter, lastSeq: latestBall.seq };
          deterministicAnswer = `${latestBall.batter} faced the most recent delivery in innings ${match.currentInnings}.`;
        }
        break;
      }

      case 'CURRENT_BOWLER': {
        if (!latestBall) {
          facts = { matchId, cycle: match.currentCycle, innings: match.currentInnings, bowler: null };
          deterministicAnswer = 'No bowler is recorded yet because no deliveries have been bowled in the current innings.';
        } else {
          facts = { matchId, cycle: match.currentCycle, innings: match.currentInnings, bowler: latestBall.bowler, lastSeq: latestBall.seq };
          deterministicAnswer = `${latestBall.bowler} bowled the most recent delivery in innings ${match.currentInnings}.`;
        }
        break;
      }

      case 'BOUNDARIES': {
        const fours = balls.filter((b) => b.runs === 4).length;
        const sixes = balls.filter((b) => b.runs === 6).length;
        const totalBoundaries = fours + sixes;
        facts = {
          matchId,
          cycle: match.currentCycle,
          innings: match.currentInnings,
          fours,
          sixes,
          totalBoundaries,
        };
        deterministicAnswer = `${totalBoundaries} boundary/boundaries have been scored in innings ${match.currentInnings} (${fours} four(s) and ${sixes} six(es)).`;
        break;
      }

      case 'SIXES': {
        const sixes = balls.filter((b) => b.runs === 6).length;
        facts = { matchId, cycle: match.currentCycle, innings: match.currentInnings, sixes };
        deterministicAnswer = `${sixes} six(es) have been scored in innings ${match.currentInnings}.`;
        break;
      }

      case 'LAST_OVER': {
        const overBalls = getLatestOverBalls(balls);
        if (overBalls.length === 0) {
          facts = {
            matchId,
            cycle: match.currentCycle,
            innings: match.currentInnings,
            overNumber: null,
            runs: 0,
            wickets: 0,
            deliveries: 0,
          };
          deterministicAnswer = 'No over has been bowled yet in the current innings.';
        } else {
          const overNumber = overBalls[0].overNumber;
          const overRuns = overBalls.reduce((sum, b) => sum + b.totalRuns, 0);
          const overWickets = overBalls.filter((b) => b.wicket).length;
          const summary = overBalls.map((b) => (b.wicket ? 'W' : String(b.totalRuns))).join(', ');
          facts = {
            matchId,
            cycle: match.currentCycle,
            innings: match.currentInnings,
            overNumber,
            runs: overRuns,
            wickets: overWickets,
            deliveries: overBalls.length,
            sequence: summary,
          };
          deterministicAnswer = `In over ${overNumber} (innings ${match.currentInnings}), ${overRuns} run(s) and ${overWickets} wicket(s) were recorded across ${overBalls.length} delivery/deliveries (${summary}).`;
        }
        break;
      }
    }

    if (
      this.aiProvider.isConfigured() &&
      intent === 'LAST_OVER' &&
      (!this.rateLimiter || this.rateLimiter.tryAcquire('ask'))
    ) {
      let budgetAllowed = true;
      if (this.budgetService) {
        const budget = await this.budgetService.tryConsume('ask');
        budgetAllowed = budget.allowed;
      }

      if (budgetAllowed) {
        try {
          const aiResult = await this.aiProvider.complete({
            systemPrompt:
              'Summarize the supplied cricket match facts in one clear sentence. Use ONLY numbers and names from the supplied JSON.',
            userPrompt: JSON.stringify({ question, facts }),
            maxTokens: 90,
            temperature: 0,
          });

          if (this.budgetService) {
            await this.budgetService.recordSuccess();
          }

          if (!containsUnexpectedNumbers(aiResult.content, facts)) {
            return {
              answer: aiResult.content,
              intent,
              grounded: true,
              provider: `${aiResult.provider}:${aiResult.model}`,
              facts,
            };
          }
          logger.warn({ intent }, 'Rejected AI Ask-the-Match output containing ungrounded numbers');
        } catch (error) {
          if (this.budgetService) {
            await this.budgetService.recordFailure(error);
          }
          logger.warn(
            { intent, err: error instanceof Error ? error.message : String(error) },
            'AI phrasing failed for Ask the Match; returning deterministic grounded answer',
          );
        }
      }
    }

    return {
      answer: deterministicAnswer,
      intent,
      grounded: true,
      provider: 'deterministic-db',
      facts,
    };
  }
}
