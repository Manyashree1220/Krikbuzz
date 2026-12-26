import { Prisma } from '@prisma/client';
import { ConflictError, NotFoundError } from '../../shared/errors';
import { calculateRunRate, formatOvers } from '../balls/scoring.service';
import { MatchesRepository, MatchWithSequence } from './matches.repository';
import { CreateMatchInput } from './matches.schemas';
import { MatchDTO } from './matches.types';

export function toMatchDTO(match: MatchWithSequence): MatchDTO {
  return {
    id: match.id,
    name: match.name,
    status: match.status,
    currentCycle: match.currentCycle,
    currentInnings: match.currentInnings,
    homeTeam: match.homeTeam,
    awayTeam: match.awayTeam,
    totalRuns: match.totalRuns,
    totalWickets: match.totalWickets,
    legalBalls: match.legalBalls,
    overs: formatOvers(match.legalBalls),
    runRate: calculateRunRate(match.totalRuns, match.legalBalls),
    lastSeq: match.sequence?.lastSeq ?? 0,
    createdAt: match.createdAt.toISOString(),
  };
}

export class MatchesService {
  constructor(private readonly repository: MatchesRepository) {}

  async listMatches(): Promise<MatchDTO[]> {
    const matches = await this.repository.findAll();
    return matches.map(toMatchDTO);
  }

  async getMatchById(id: string): Promise<MatchDTO> {
    const match = await this.repository.findById(id);
    if (!match) {
      throw new NotFoundError(`Match '${id}' not found`);
    }
    return toMatchDTO(match);
  }

  async createMatch(input: CreateMatchInput): Promise<MatchDTO> {
    try {
      const match = await this.repository.create(input);
      return toMatchDTO(match);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictError(`Match '${input.id}' already exists`);
      }
      throw error;
    }
  }
}
