import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LoaderCircle } from "lucide-react";
import { useId, useState, type FormEvent } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { describeError, hasStatus } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { loadService } from "@/services";
import { useAuthStore, type AuthPromptMode } from "@/stores/auth.store";

interface AuthFormProps {
  mode: AuthPromptMode;
  onModeChange?: (mode: AuthPromptMode) => void;
  onSuccess?: () => void;
  className?: string;
}

/**
 * Shared Login / Signup form.
 * - Signup always creates an ordinary fan (no role selector).
 * - Passwords are never persisted anywhere.
 * - Existing prediction/chat drafts in component state or stores remain untouched.
 */
export function AuthForm({ mode, onModeChange, onSuccess, className }: AuthFormProps) {
  const queryClient = useQueryClient();
  const setSession = useAuthStore((s) => s.setSession);
  const nameId = useId();
  const emailId = useId();
  const passwordId = useId();
  const errorId = useId();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: async () => {
      const service = await loadService();
      if (mode === "signup") {
        return service.signup({ name: name.trim(), email: email.trim(), password });
      }
      return service.login({ email: email.trim(), password });
    },
    onSuccess: (session) => {
      setPassword("");
      setSession(session);
      // Revalidate personalised prediction eligibility and leaderboard rank after auth.
      void queryClient.invalidateQueries({ queryKey: ["prediction-state"] });
      void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
      onSuccess?.();
    },
  });

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setValidationError(null);

    const trimmedEmail = email.trim();
    if (mode === "signup" && name.trim().length < 2) {
      setValidationError("Enter your display name (at least 2 characters).");
      return;
    }
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setValidationError("Enter a valid email address.");
      return;
    }
    if (password.length < (mode === "signup" ? 8 : 1)) {
      setValidationError(
        mode === "signup" ? "Password must be at least 8 characters." : "Enter your password.",
      );
      return;
    }
    mutation.mutate();
  };

  let serverError: string | null = null;
  if (mutation.isError) {
    if (hasStatus(mutation.error, 401) && mode === "login") {
      serverError = "Invalid email or password.";
    } else if (hasStatus(mutation.error, 409) && mode === "signup") {
      serverError = "An account with this email already exists. Try logging in instead.";
    } else {
      serverError = describeError(
        mutation.error,
        "Could not complete authentication. Please try again.",
      );
    }
  }

  const shownError = validationError ?? serverError;

  return (
    <form onSubmit={handleSubmit} noValidate className={cn("space-y-4", className)}>
      {mode === "signup" ? (
        <div className="space-y-1.5">
          <Label htmlFor={nameId} className="text-[13px] font-semibold text-foreground">
            Name
          </Label>
          <Input
            id={nameId}
            type="text"
            autoComplete="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Your fan name"
            disabled={mutation.isPending}
            className="h-11 rounded-md border-control bg-card text-[15px] focus-visible:ring-ring"
            required
          />
        </div>
      ) : null}

      <div className="space-y-1.5">
        <Label htmlFor={emailId} className="text-[13px] font-semibold text-foreground">
          Email
        </Label>
        <Input
          id={emailId}
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          disabled={mutation.isPending}
          className="h-11 rounded-md border-control bg-card text-[15px] focus-visible:ring-ring"
          required
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={passwordId} className="text-[13px] font-semibold text-foreground">
          Password
        </Label>
        <Input
          id={passwordId}
          type="password"
          autoComplete={mode === "signup" ? "new-password" : "current-password"}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={mode === "signup" ? "At least 8 characters" : "Enter password"}
          disabled={mutation.isPending}
          aria-describedby={shownError ? errorId : undefined}
          className="h-11 rounded-md border-control bg-card text-[15px] focus-visible:ring-ring"
          required
        />
      </div>

      {shownError ? (
        <p
          id={errorId}
          role="alert"
          className="rounded-md border border-wicket/30 bg-wicket-soft px-3 py-2 text-[13px] font-medium text-wicket"
        >
          {shownError}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={mutation.isPending}
        className="focus-ring inline-flex h-11 w-full items-center justify-center gap-2 rounded-md bg-primary px-4 text-[14px] font-bold text-primary-foreground transition-opacity hover:opacity-95 disabled:opacity-60"
      >
        {mutation.isPending ? (
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
        ) : null}
        {mode === "signup"
          ? mutation.isPending
            ? "Creating account…"
            : "Create fan account"
          : mutation.isPending
            ? "Logging in…"
            : "Log in"}
      </button>

      {onModeChange ? (
        <p className="pt-1 text-center text-[13px] text-muted-foreground">
          {mode === "login" ? "New to Krikbuzz Live? " : "Already have an account? "}
          <button
            type="button"
            onClick={() => {
              setValidationError(null);
              mutation.reset();
              onModeChange(mode === "login" ? "signup" : "login");
            }}
            className="focus-ring rounded-sm font-bold text-primary underline underline-offset-4 hover:opacity-80"
          >
            {mode === "login" ? "Sign up" : "Log in"}
          </button>
        </p>
      ) : null}
    </form>
  );
}
