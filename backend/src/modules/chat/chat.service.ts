import { UnprocessableEntityError } from '../../shared/errors';
import { ModerationService } from '../ai/moderation.service';
import { ChatRepository } from './chat.repository';
import { ChatBroadcaster, ChatMessageDTO } from './chat.types';

export interface ChatServiceConfig {
  maxMessages: number;
  windowSeconds: number;
}

export class ChatService {
  constructor(
    private readonly repository: ChatRepository,
    private readonly moderationService: ModerationService,
    private readonly broadcaster: ChatBroadcaster | null,
    private readonly config: ChatServiceConfig,
  ) {}

  async getRecentMessages(matchId: string, limit = 50): Promise<ChatMessageDTO[]> {
    return this.repository.listRecentMessages(matchId, limit);
  }

  async postMessage(
    matchId: string,
    userId: string,
    rawText: string,
  ): Promise<ChatMessageDTO> {
    const text = rawText.trim();

    // 1. Run moderation BEFORE persisting or broadcasting.
    //    Abusive content returns HTTP 422 and is never stored or broadcast.
    const moderation = await this.moderationService.moderate(text);
    if (!moderation.allowed) {
      throw new UnprocessableEntityError(
        moderation.reason || 'Message rejected by moderation',
        'MODERATION_REJECTED',
        {
          categories: moderation.flaggedCategories,
          provider: moderation.provider,
          fallbackUsed: moderation.fallbackUsed,
        },
      );
    }

    // 2. Race-safe per-user, per-match rate limit + DB persistence
    const savedMessage = await this.repository.createWithRateLimit({
      matchId,
      userId,
      text,
      moderationProvider: moderation.provider,
      maxMessages: this.config.maxMessages,
      windowSeconds: this.config.windowSeconds,
    });

    // 3. Broadcast strictly AFTER commit succeeds
    if (this.broadcaster) {
      this.broadcaster.broadcastChat({
        type: 'chat',
        matchId,
        message: savedMessage,
      });
    }

    return savedMessage;
  }
}
