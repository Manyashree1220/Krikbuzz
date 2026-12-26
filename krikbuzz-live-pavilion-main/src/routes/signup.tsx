import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";

import { Wordmark } from "@/components/brand/Wordmark";
import { AuthForm } from "@/features/auth/AuthForm";

export const Route = createFileRoute("/signup")({
  head: () => ({
    meta: [
      { title: "Sign up — Krikbuzz Live" },
      { name: "description", content: "Create a Krikbuzz Live fan account." },
    ],
  }),
  component: SignupPage,
});

function SignupPage() {
  const navigate = useNavigate();

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="border-b border-pavilion-line bg-pavilion px-4 py-3">
        <div className="mx-auto flex max-w-[1320px] items-center justify-between lg:px-4">
          <Link
            to="/match/$matchId"
            params={{ matchId: "demo" }}
            className="focus-ring-lime rounded-sm"
          >
            <Wordmark tone="dark" />
          </Link>
          <Link
            to="/match/$matchId"
            params={{ matchId: "demo" }}
            className="focus-ring-lime inline-flex min-h-[40px] items-center rounded-sm px-2 text-[13px] font-semibold text-pavilion-muted hover:text-pavilion-foreground"
          >
            Back to live match
          </Link>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[420px] flex-1 flex-col justify-center px-4 py-10">
        <div className="rounded-lg border border-border bg-card p-6">
          <p className="eyebrow text-primary">Join the pavilion</p>
          <h1 className="mt-1 font-display text-[30px] font-bold uppercase leading-none text-pavilion">
            Create account
          </h1>
          <p className="mt-1.5 text-[14px] text-muted-foreground">
            Call upcoming overs, earn points on the leaderboard, and talk cricket live.
          </p>

          <AuthForm
            mode="signup"
            onModeChange={(next) => {
              if (next === "login") void navigate({ to: "/login" });
            }}
            onSuccess={() => void navigate({ to: "/match/$matchId", params: { matchId: "demo" } })}
            className="mt-5"
          />
        </div>
      </main>
    </div>
  );
}
