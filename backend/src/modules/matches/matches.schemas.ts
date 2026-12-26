import { MatchStatus } from '@prisma/client';
import { z } from 'zod';

export const createMatchSchema = z.object({
  id: z
    .string()
    .trim()
    .min(2)
    .max(64)
    .regex(/^[a-z0-9-]+$/, 'Match id must contain lowercase alphanumeric characters and hyphens only'),
  name: z.string().trim().min(2).max(120),
  homeTeam: z.string().trim().min(2).max(80),
  awayTeam: z.string().trim().min(2).max(80),
  status: z.nativeEnum(MatchStatus).optional().default(MatchStatus.SCHEDULED),
});

export type CreateMatchInput = z.infer<typeof createMatchSchema>;
