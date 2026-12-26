import { NextFunction, Request, Response } from 'express';
import { BadRequestError, UnauthorizedError } from '../../shared/errors';
import { parseNonNegativeInt } from '../../shared/types';
import { CreateChatMessageInput } from './chat.schemas';
import { ChatService } from './chat.service';

export class ChatController {
  constructor(private readonly service: ChatService) {}

  listMessages = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const matchId = String(req.params.id);
      let limit = 50;
      if (req.query.limit !== undefined) {
        const parsed = parseNonNegativeInt(req.query.limit);
        if (parsed === null || parsed < 1 || parsed > 200) {
          throw new BadRequestError('Query parameter "limit" must be an integer between 1 and 200');
        }
        limit = parsed;
      }
      const messages = await this.service.getRecentMessages(matchId, limit);
      res.status(200).json({ messages });
    } catch (error) {
      next(error);
    }
  };

  postMessage = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError('Authentication required');
      }
      const matchId = String(req.params.id);
      const { text } = req.body as CreateChatMessageInput;
      // User identity ALWAYS comes from verified JWT, never from client body
      const message = await this.service.postMessage(matchId, req.user.id, text);
      res.status(201).json({ message });
    } catch (error) {
      next(error);
    }
  };
}
