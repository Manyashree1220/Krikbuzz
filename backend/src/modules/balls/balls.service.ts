import { NotFoundError } from '../../shared/errors';
import { BallsRepository, toBallDTO } from './balls.repository';
import { BallDTO } from './balls.types';

export class BallsService {
  constructor(private readonly repository: BallsRepository) {}

  async getBallsSince(matchId: string, since: number): Promise<BallDTO[]> {
    const exists = await this.repository.matchExists(matchId);
    if (!exists) {
      throw new NotFoundError(`Match '${matchId}' not found`);
    }

    const balls = await this.repository.findBallsSince(matchId, since);
    return balls.map(toBallDTO);
  }
}
