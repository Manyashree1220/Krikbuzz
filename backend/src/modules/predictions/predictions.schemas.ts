import { z } from 'zod';

export const createPredictionSchema = z.object({
  cycle: z.number().int().min(1).optional(),
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(0).max(19),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

export type CreatePredictionInput = z.infer<typeof createPredictionSchema>;
