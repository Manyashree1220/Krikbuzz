import { z } from 'zod';
import { env } from '../../config/env';

export const createChatMessageSchema = z.object({
  text: z
    .string()
    .trim()
    .min(1, 'Chat message cannot be empty')
    .max(
      env.CHAT_MAX_MESSAGE_LENGTH,
      `Chat message must be at most ${env.CHAT_MAX_MESSAGE_LENGTH} characters`,
    ),
});

export type CreateChatMessageInput = z.infer<typeof createChatMessageSchema>;
