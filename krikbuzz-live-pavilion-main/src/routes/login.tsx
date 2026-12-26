import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";

import { Wordmark } from "@/components/brand/Wordmark";
import { AuthForm } from "@/features/auth/AuthForm";

export const Route = createFileRoute("/login")({
  head: () => ({
    meta: [
      { title: "Log in — Krikbuzz Live" },
      {
        name: "description",
        content: "Log in to call overs and join The Stands on Krikbuzz Live.",
      },
    ],
  }),
  component: LoginPage,
});

function LoginPage() {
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
          <p className="eyebrow text-primary">Every ball. Every moment.</p>
          <h1 className="mt-1 font-display text-[30px] font-bold uppercase leading-none text-pavilion">
            Log in
          </h1>
          <p className="mt-1.5 text-[14px] text-muted-foreground">
            Sign in to call the next over and post in The Stands.
          </p>

          <AuthForm
            mode="login"
            onModeChange={(next) => {
              if (next === "signup") void navigate({ to: "/signup" });
            }}
            onSuccess={() => void navigate({ to: "/match/$matchId", params: { matchId: "demo" } })}
            className="mt-5"
          />
        </div>
      </main>
    </div>
  );
}
