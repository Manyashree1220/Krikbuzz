import { z } from 'zod';
import { isValidNonNegativeIntString } from '../../shared/types';

export const matchIdParamsSchema = z.object({
  id: z.string().trim().min(1, 'Match ID is required').max(100),
});

export const ballsSinceQuerySchema = z.object({
  since: z
    .string()
    .optional()
    .default('0')
    .refine((val) => isValidNonNegativeIntString(val), {
      message: 'since must be a non-negative integer',
    })
    .transform((val) => Number(val)),
});

export type MatchIdParams = z.infer<typeof matchIdParamsSchema>;
export type BallsSinceQuery = z.infer<typeof ballsSinceQuerySchema>;
