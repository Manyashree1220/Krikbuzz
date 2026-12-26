import { ExtraType } from '@prisma/client';

export interface AiProviderStatus {
  provider: string;
  model: string | null;
  configured: boolean;
  baseUrl: string | null;
}

export interface ChatCompletionOptions {
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
  temperature?: number;
}

export interface ChatCompletionResult {
  content: string;
  provider: string;
  model: string;
}

export interface AiProvider {
  isConfigured(): boolean;
  getStatus(): AiProviderStatus;
  complete(options: ChatCompletionOptions): Promise<ChatCompletionResult>;
}

export interface ModerationOutcome {
  allowed: boolean;
  reason: string | null;
  provider: string;
  fallbackUsed: boolean;
  flaggedCategories: string[];
}

export interface CommentaryBallInput {
  matchId: string;
  seq: number;
  innings: number;
  overNumber: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  runs: number;
  extras: number;
  totalRuns: number;
  extraType: ExtraType;
  wicket: boolean;
  legal: boolean;
}

export interface CommentaryEvent {
  type: 'commentary';
  matchId: string;
  seq: number;
  commentary: string;
}

export interface AskResponseDTO {
  answer: string;
  intent: string;
  grounded: boolean;
  provider: string;
  facts?: Record<string, unknown>;
}
