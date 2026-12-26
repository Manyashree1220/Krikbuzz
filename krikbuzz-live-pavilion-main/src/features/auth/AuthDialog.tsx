import { useState, useEffect } from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuthStore, type AuthPromptMode } from "@/stores/auth.store";

import { AuthForm } from "./AuthForm";

/**
 * Global authentication dialog (modal on desktop, bottom sheet on narrow mobile).
 * Opened from Header controls, Call the Over, or The Stands without losing match state
 * or user drafts.
 */
export function AuthDialog() {
  const prompt = useAuthStore((s) => s.prompt);
  const closePrompt = useAuthStore((s) => s.closePrompt);
  const [mode, setMode] = useState<AuthPromptMode>("login");

  useEffect(() => {
    if (prompt) setMode(prompt.mode);
  }, [prompt]);

  return (
    <Dialog open={prompt !== null} onOpenChange={(open) => (!open ? closePrompt() : undefined)}>
      <DialogContent className="top-auto bottom-0 left-0 right-0 max-h-[92dvh] translate-x-0 translate-y-0 overflow-y-auto rounded-t-[16px] rounded-b-none border-border bg-card p-6 pb-[calc(24px+var(--safe-bottom))] shadow-overlay sm:top-1/2 sm:bottom-auto sm:left-1/2 sm:right-auto sm:w-full sm:max-w-[420px] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-[16px] sm:pb-6">
        <DialogHeader className="text-left">
          <DialogTitle className="font-display text-[26px] font-bold uppercase tracking-tight text-pavilion">
            {mode === "signup" ? "Join the pavilion" : "Log in to Krikbuzz Live"}
          </DialogTitle>
          <DialogDescription className="text-[14px] text-muted-foreground">
            {prompt?.reason ??
              (mode === "signup"
                ? "Create a fan account to call overs, climb the leaderboard, and join The Stands."
                : "Sign in to call overs and post in The Stands.")}
          </DialogDescription>
        </DialogHeader>
        <AuthForm mode={mode} onModeChange={setMode} onSuccess={closePrompt} className="mt-2" />
      </DialogContent>
    </Dialog>
  );
}
