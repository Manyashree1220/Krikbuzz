import { useMutation, useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowUpRight,
  LoaderCircle,
  RefreshCw,
  Sparkles,
  WifiOff,
} from "lucide-react";
import { useId, useState, type FormEvent } from "react";

import { queryKeys } from "@/features/matches/MatchRealtimeProvider";
import { useOnline } from "@/hooks/use-online";
import { describeError } from "@/lib/errors";
import { splitStatistics } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import { loadService } from "@/services";
import { useAskStore, type AskTurn } from "@/stores/ask.store";

const SUGGESTED_QUESTIONS: readonly string[] = [
  "Who is the top scorer?",
  "What happened in the last over?",
  "How many wickets have fallen?",
  "What is the current run rate?",
  "Who scored the most boundaries?",
];

const EMPTY_TURNS: AskTurn[] = [];

/** Renders AI answer text safely with numeric statistics emphasised, never injecting HTML. */
function SafeAnswerText({ text }: { text: string }) {
  const parts = splitStatistics(text);
  return (
    <p className="text-[14px] leading-[1.55] text-foreground">
      {parts.map((part, index) =>
        part.stat ? (
          <strong key={index} className="tnum font-bold text-pavilion">
            {part.text}
          </strong>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </p>
  );
}

function formatProviderLabel(provider: string | null | undefined): string | null {
  if (!provider) return null;
  if (provider === "deterministic-db") return "Verified match database";
  if (provider === "grounded-refusal") return "Outside match data";
  if (provider.startsWith("gemini:")) return "Grounded Gemini synthesis";
  return provider;
}

/**
 * Ask the Match — contextual AI match analyst grounded in backend match data.
 * Session-local history only (clearly noted). Never calls an LLM directly.
 */
export function AskTheMatch({ matchId, className }: { matchId: string; className?: string }) {
  const online = useOnline();
  const inputId = useId();
  const [question, setQuestion] = useState("");
  const turns = useAskStore((s) => s.turnsByMatch[matchId] ?? EMPTY_TURNS);
  const appendTurn = useAskStore((s) => s.appendTurn);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);

  const aiStatusQuery = useQuery({
    queryKey: queryKeys.aiStatus,
    queryFn: async ({ signal }) => {
      const service = await loadService();
      return service.getAiStatus ? service.getAiStatus(signal) : null;
    },
    staleTime: 60_000,
    retry: false,
  });
  const aiPaused = aiStatusQuery.data?.circuitBreaker.state === "OPEN";

  const askMutation = useMutation({
    retry: false,
    mutationFn: async (q: string) => {
      const service = await loadService();
      return service.ask(matchId, q);
    },
    onSuccess: (result, asked) => {
      setPendingQuestion(null);
      appendTurn(matchId, {
        id: `${Date.now()}-${turns.length}`,
        question: asked,
        result,
        error: null,
      });
    },
    onError: (error, asked) => {
      setPendingQuestion(null);
      appendTurn(matchId, {
        id: `${Date.now()}-${turns.length}`,
        question: asked,
        result: null,
        error: describeError(error, "Couldn't get an answer right now. Please try again."),
      });
    },
  });

  const submitQuestion = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed || askMutation.isPending || !online) return;
    setQuestion("");
    setPendingQuestion(trimmed);
    askMutation.mutate(trimmed);
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    submitQuestion(question);
  };

  return (
    <section aria-labelledby="ask-heading" className={cn("flex flex-col space-y-3", className)}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="size-4 text-primary" aria-hidden="true" />
          <h2
            id="ask-heading"
            className="font-display text-[20px] font-bold uppercase tracking-tight text-pavilion"
          >
            Ask the Match
          </h2>
        </div>
        {turns.length > 0 ? (
          <span className="text-[11px] font-medium text-muted-foreground">Session history</span>
        ) : null}
      </div>

      {/* Suggested prompts */}
      {aiPaused ? (
        <p className="rounded-sm border border-border bg-muted/70 px-2.5 py-1.5 text-[12px] font-medium text-muted-foreground">
          Database stats mode: answers come directly from match records while live AI synthesis
          awaits its daily quota reset.
        </p>
      ) : null}

      <div className="flex flex-wrap gap-1.5" aria-label="Suggested match questions">
        {SUGGESTED_QUESTIONS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            disabled={askMutation.isPending || !online}
            onClick={() => submitQuestion(prompt)}
            className="focus-ring inline-flex min-h-[36px] items-center gap-1 rounded-sm border border-border bg-card px-2.5 text-left text-[12px] font-semibold text-foreground transition-colors hover:border-control hover:bg-muted disabled:opacity-50"
          >
            <span>{prompt}</span>
            <ArrowUpRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
        ))}
      </div>

      {!online ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-md bg-warning-soft px-3 py-2 text-[13px] font-medium text-warning"
        >
          <WifiOff className="size-4 shrink-0" aria-hidden="true" />
          You're offline. Reconnect to ask the match.
        </div>
      ) : null}

      {/* Conversation turns */}
      {turns.length > 0 || pendingQuestion ? (
        <div className="divide-y divide-border border-y border-border bg-card">
          {turns.map((turn) => (
            <article key={turn.id} className="space-y-2 p-3.5">
              <p className="text-[13px] font-bold text-pavilion">{turn.question}</p>
              {turn.error ? (
                <div role="alert" className="space-y-2">
                  <div className="flex items-start gap-2 text-[13px] text-wicket">
                    <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <p>{turn.error}</p>
                  </div>
                  <button
                    type="button"
                    disabled={!online || askMutation.isPending}
                    onClick={() => submitQuestion(turn.question)}
                    className="focus-ring inline-flex min-h-[36px] items-center gap-1.5 rounded-sm border border-control bg-card px-3 text-xs font-bold text-foreground hover:bg-muted disabled:opacity-50"
                  >
                    <RefreshCw className="size-3.5" aria-hidden="true" />
                    Retry question
                  </button>
                </div>
              ) : turn.result ? (
                <div
                  className={cn(
                    "space-y-1.5",
                    turn.result.supported === false && "rounded-sm bg-muted px-3 py-2",
                  )}
                >
                  {turn.result.supported === false ? (
                    <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      Outside match data
                    </p>
                  ) : null}
                  <SafeAnswerText text={turn.result.answer} />
                  {turn.result.snapshotSeq !== null || turn.result.provider ? (
                    <p className="tnum text-[11px] font-medium text-muted-foreground">
                      {turn.result.snapshotSeq !== null
                        ? `Based on match data through delivery #${turn.result.snapshotSeq}`
                        : null}
                      {turn.result.snapshotSeq !== null && turn.result.provider ? " · " : null}
                      {turn.result.provider ? formatProviderLabel(turn.result.provider) : null}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </article>
          ))}

          {pendingQuestion ? (
            <div className="space-y-1.5 p-3.5" aria-live="polite">
              <p className="text-[13px] font-bold text-pavilion">{pendingQuestion}</p>
              <p className="inline-flex items-center gap-2 text-[13px] font-medium text-muted-foreground">
                <LoaderCircle className="size-3.5 animate-spin text-primary" aria-hidden="true" />
                Checking match data…
              </p>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="border-t border-border pt-3 text-[13px] text-muted-foreground">
          Ask about scores, wickets, overs, run rate or boundaries. Answers come strictly from this
          match's data.
        </p>
      )}

      {/* Question composer */}
      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <label htmlFor={inputId} className="sr-only">
          Ask a question about this match
        </label>
        <input
          id={inputId}
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={online ? "Ask about the match…" : "Offline — reconnect to ask"}
          disabled={!online || askMutation.isPending}
          className="focus-ring h-11 min-w-0 flex-1 scroll-mb-24 rounded-md border border-control bg-card px-3 text-[14px] text-foreground placeholder:text-muted-foreground disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={!question.trim() || askMutation.isPending || !online}
          className="focus-ring inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-md bg-pavilion px-4 text-[13px] font-bold text-lime transition-opacity hover:opacity-95 disabled:opacity-45"
        >
          Ask
        </button>
      </form>
    </section>
  );
}
