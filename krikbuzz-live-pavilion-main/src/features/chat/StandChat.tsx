import { useMutation, useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowDown,
  LoaderCircle,
  MessageSquare,
  SendHorizontal,
  WifiOff,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { SkeletonLine, StatePanel } from "@/components/feedback/StatePanel";
import { queryKeys } from "@/features/matches/MatchRealtimeProvider";
import { useOnline } from "@/hooks/use-online";
import { describeError, hasStatus, isApiError } from "@/lib/errors";
import { formatTime, initials } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import { loadService } from "@/services";
import { useAuthStore } from "@/stores/auth.store";
import { useChatStore } from "@/stores/chat.store";
import { useConnectionStore } from "@/stores/connection.store";

const MAX_LENGTH = 500;

/**
 * The Stands — match-specific realtime fan chat.
 * - Chronological (newest at bottom), auto-scroll only when already near bottom.
 * - HTTP 422 displays respectful moderation notice without posting the message.
 * - HTTP 429 displays rate-limit notice with countdown ONLY when server sends Retry-After.
 * - Draft is preserved on every failure and across authentication prompts.
 * - Never auto-resends failed messages after reconnect.
 */
export function StandChat({
  matchId,
  className,
  heightClass = "h-[min(62dvh,520px)] lg:h-[420px]",
}: {
  matchId: string;
  className?: string;
  heightClass?: string;
}) {
  const online = useOnline();
  const user = useAuthStore((s) => s.user);
  const openPrompt = useAuthStore((s) => s.openPrompt);
  const connStatus = useConnectionStore((s) => s.status);
  const messages = useChatStore((s) => s.messages);
  const ids = useChatStore((s) => s.ids);
  const draft = useChatStore((s) => s.draft);
  const setDraft = useChatStore((s) => s.setDraft);
  const addMessages = useChatStore((s) => s.add);

  const inputId = useId();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const stickBottomRef = useRef(true);
  const initialCountRef = useRef<number | null>(null);
  const [showJump, setShowJump] = useState(false);
  const [srAnnouncement, setSrAnnouncement] = useState("");
  const [errorBanner, setErrorBanner] = useState<{
    kind: "moderation" | "ratelimit" | "error";
    message: string;
  } | null>(null);
  const [retrySeconds, setRetrySeconds] = useState<number | null>(null);

  const historyQuery = useQuery({
    queryKey: queryKeys.chatHistory(matchId),
    queryFn: async ({ signal }) => {
      const service = await loadService();
      return service.getChatHistory(matchId, signal);
    },
    staleTime: 30_000,
  });

  // Merge server chat history into the deduplicated store when supported.
  useEffect(() => {
    if (historyQuery.data?.supported && historyQuery.data.messages.length > 0) {
      addMessages(historyQuery.data.messages);
    }
  }, [historyQuery.data, addMessages]);

  // Countdown tick only when the backend supplied an explicit retryAfterSeconds value.
  useEffect(() => {
    if (retrySeconds === null || retrySeconds <= 0) return;
    const timer = window.setInterval(() => {
      setRetrySeconds((prev) => (prev !== null && prev > 1 ? prev - 1 : null));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [retrySeconds]);

  // Scroll to bottom when new messages arrive if near bottom, and politely announce ONLY live arrivals (not initial history).
  useEffect(() => {
    const el = scrollerRef.current;
    if (el) {
      if (stickBottomRef.current) {
        el.scrollTop = el.scrollHeight;
        setShowJump(false);
      } else if (ids.length > 0) {
        setShowJump(true);
      }
    }
    if (initialCountRef.current === null) {
      if (!historyQuery.isLoading) initialCountRef.current = ids.length;
      return;
    }
    if (ids.length > initialCountRef.current) {
      const latestId = ids[ids.length - 1];
      const latest = latestId ? messages[latestId] : undefined;
      if (latest) setSrAnnouncement(`${latest.name}: ${latest.text}`);
      initialCountRef.current = ids.length;
    }
  }, [ids, messages, historyQuery.isLoading]);

  const handleScroll = () => {
    const el = scrollerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distance < 80;
    stickBottomRef.current = nearBottom;
    if (nearBottom) setShowJump(false);
  };

  const scrollToBottom = () => {
    const el = scrollerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    stickBottomRef.current = true;
    setShowJump(false);
  };

  const sendMutation = useMutation({
    retry: false, // Never auto-resend chat posts.
    mutationFn: async (text: string) => {
      const service = await loadService();
      return service.postChat(matchId, text);
    },
    onSuccess: (accepted) => {
      if (accepted) addMessages([accepted]);
      setDraft("");
      setErrorBanner(null);
      setRetrySeconds(null);
      stickBottomRef.current = true;
    },
    onError: (error) => {
      // Draft is deliberately preserved in every error case.
      if (hasStatus(error, 401)) {
        openPrompt("login", "Log in to post in The Stands. Your message is saved.");
        return;
      }
      if (hasStatus(error, 403)) {
        setErrorBanner({
          kind: "error",
          message: "Only fan accounts can post messages in The Stands.",
        });
        return;
      }
      if (hasStatus(error, 422)) {
        const msg = isApiError(error) ? error.message.toLowerCase() : "";
        const isFailClosed = msg.includes("fail-closed") || msg.includes("unavailable");
        setErrorBanner({
          kind: "moderation",
          message: isFailClosed
            ? "This message couldn't be verified while AI moderation is paused. Keep it clearly safe and cricket-focused."
            : "This message wasn't posted. Please keep the conversation respectful.",
        });
        return;
      }
      if (hasStatus(error, 429)) {
        const secs = isApiError(error) ? error.retryAfterSeconds : null;
        if (secs !== null && secs > 0) setRetrySeconds(secs);
        setErrorBanner({
          kind: "ratelimit",
          message: "You're sending messages too quickly. Try again shortly.",
        });
        return;
      }
      setErrorBanner({
        kind: "error",
        message: describeError(error, "Message couldn't be sent. Your draft is saved."),
      });
    },
  });

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text || sendMutation.isPending || !online || (retrySeconds !== null && retrySeconds > 0))
      return;
    if (!user) {
      openPrompt("login", "Log in to join The Stands. Your message is saved.");
      return;
    }
    setErrorBanner(null);
    sendMutation.mutate(text);
  };

  const disconnected =
    !online ||
    connStatus === "reconnecting" ||
    connStatus === "offline" ||
    connStatus === "unavailable";

  return (
    <section aria-labelledby="chat-heading" className={cn("flex flex-col", className)}>
      <div className="flex items-center justify-between gap-2 pb-2.5">
        <div className="flex items-center gap-2">
          <MessageSquare className="size-4 text-primary" aria-hidden="true" />
          <h2
            id="chat-heading"
            className="font-display text-[20px] font-bold uppercase tracking-tight text-pavilion"
          >
            The Stands
          </h2>
        </div>
        {disconnected ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-warning">
            <WifiOff className="size-3" aria-hidden="true" />
            {online ? "Reconnecting" : "Offline"}
          </span>
        ) : null}
      </div>

      <p role="status" aria-live="polite" className="sr-only">
        {srAnnouncement}
      </p>

      {/* Messages frame */}
      <div
        className={cn(
          "relative flex flex-col overflow-hidden border-y border-border bg-card",
          heightClass,
        )}
      >
        <div
          ref={scrollerRef}
          onScroll={handleScroll}
          aria-live="off"
          aria-label="Fan chat messages"
          className="flex-1 overflow-y-auto px-3 py-3"
        >
          {historyQuery.isLoading && ids.length === 0 ? (
            <div aria-busy="true" className="space-y-3 py-2">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-start gap-2.5">
                  <SkeletonLine className="size-7 shrink-0 rounded-full" />
                  <div className="flex-1 space-y-1.5">
                    <SkeletonLine className="h-3 w-24" />
                    <SkeletonLine className="h-4 w-4/5" />
                  </div>
                </div>
              ))}
            </div>
          ) : ids.length === 0 ? (
            <StatePanel title="Quiet in The Stands" className="py-8">
              {historyQuery.data && !historyQuery.data.supported
                ? "New messages posted while you're here will appear live."
                : "Start the match conversation — share your read on the pitch or the next over."}
            </StatePanel>
          ) : (
            <ul className="space-y-3">
              {ids.map((id) => {
                const msg = messages[id];
                if (!msg) return null;
                const isMine = user !== null && msg.userId === user.id;
                const time = formatTime(msg.timestamp);
                return (
                  <li key={msg.id} className="flex animate-fade-in items-start gap-2.5">
                    <span
                      aria-hidden="true"
                      className={cn(
                        "mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold",
                        isMine ? "bg-pavilion text-lime" : "bg-muted text-pavilion",
                      )}
                    >
                      {initials(msg.name)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span
                          className={cn(
                            "truncate text-[13px] font-bold",
                            isMine ? "text-primary" : "text-foreground",
                          )}
                        >
                          {msg.name}
                          {isMine ? (
                            <span className="ml-1 text-[11px] font-semibold text-muted-foreground">
                              (you)
                            </span>
                          ) : null}
                        </span>
                        {time ? (
                          <span className="tnum shrink-0 text-[11px] text-muted-foreground">
                            {time}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 break-words text-[14px] leading-[1.45] text-foreground">
                        {msg.text}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {sendMutation.isPending ? (
            <div className="mt-3 flex items-center gap-2 text-[12px] font-medium text-muted-foreground">
              <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
              Posting message…
            </div>
          ) : null}
        </div>

        {showJump ? (
          <button
            type="button"
            onClick={scrollToBottom}
            className="focus-ring absolute bottom-3 left-1/2 inline-flex min-h-[36px] -translate-x-1/2 items-center gap-1 rounded-md bg-pavilion px-3 text-[12px] font-bold text-lime shadow-float"
          >
            <ArrowDown className="size-3.5" aria-hidden="true" />
            Latest messages
          </button>
        ) : null}
      </div>

      {/* Feedback banner */}
      {errorBanner ? (
        <div
          role="alert"
          className={cn(
            "mt-2 flex items-start gap-2 rounded-md border px-3 py-2 text-[13px] font-medium",
            errorBanner.kind === "moderation"
              ? "border-wicket/30 bg-wicket-soft text-wicket"
              : errorBanner.kind === "ratelimit"
                ? "border-warning/40 bg-warning-soft text-warning"
                : "border-wicket/30 bg-wicket-soft text-wicket",
          )}
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>
            {errorBanner.message}
            {errorBanner.kind === "ratelimit" && retrySeconds !== null && retrySeconds > 0
              ? ` (${retrySeconds}s)`
              : ""}
          </p>
        </div>
      ) : null}

      {/* Composer */}
      <form onSubmit={handleSubmit} className="mt-2.5 flex items-center gap-2">
        <label htmlFor={inputId} className="sr-only">
          Message The Stands
        </label>
        <input
          id={inputId}
          type="text"
          maxLength={MAX_LENGTH}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            if (errorBanner && errorBanner.kind !== "ratelimit") setErrorBanner(null);
          }}
          placeholder={
            !online
              ? "Offline — reconnect to chat"
              : user
                ? "Say something about the match…"
                : "Sign in to post in The Stands…"
          }
          disabled={!online || sendMutation.isPending}
          className="focus-ring h-11 min-w-0 flex-1 scroll-mb-24 rounded-md border border-control bg-card px-3 text-[14px] text-foreground placeholder:text-muted-foreground disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={
            !draft.trim() ||
            sendMutation.isPending ||
            !online ||
            (retrySeconds !== null && retrySeconds > 0)
          }
          aria-label={user ? "Send message" : "Log in to send message"}
          className="focus-ring inline-flex size-11 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground transition-opacity hover:opacity-95 disabled:opacity-45"
        >
          {sendMutation.isPending ? (
            <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <SendHorizontal className="size-4" aria-hidden="true" />
          )}
        </button>
      </form>
      <p className="mt-1.5 text-[11px] text-muted-foreground">
        {user ? "Max 5 messages per 10 seconds." : "Guests can read live. Log in to post."}
      </p>
    </section>
  );
}
