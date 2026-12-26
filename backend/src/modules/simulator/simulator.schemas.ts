import { z } from 'zod';

/**
 * Strict request schema for POST /api/matches/:id/simulate.
 * Rejects unknown fields so clients can never directly manipulate scoreboard values.
 */
export const simulateMatchSchema = z
  .object({
    count: z.number().int().min(1).max(6).optional().default(1),
  })
  .strict();

export type SimulateMatchInput = z.infer<typeof simulateMatchSchema>;
