import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  HeadContent,
  Link,
  Outlet,
  Scripts,
  createRootRouteWithContext,
  useRouter,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";

import { ConfigErrorScreen } from "@/components/feedback/ConfigErrorScreen";
import { AuthDialog } from "@/features/auth/AuthDialog";
import { SessionExpiredBanner } from "@/features/auth/SessionExpiredBanner";
import { reportLovableError } from "@/lib/lovable-error-reporting";
import { loadService } from "@/services";
import { getAppConfig } from "@/services/config";
import { useAuthStore } from "@/stores/auth.store";

import appCss from "../styles.css?url";

function NotFoundComponent() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <p className="font-display text-7xl font-bold text-pavilion">404</p>
        <h1 className="mt-2 font-display text-2xl font-bold uppercase text-foreground">
          Page not found
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/match/$matchId"
            params={{ matchId: "demo" }}
            className="focus-ring inline-flex min-h-[44px] items-center justify-center rounded-md bg-pavilion px-5 text-sm font-bold text-lime transition-opacity hover:opacity-90"
          >
            Go to live match
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: ErrorComponentProps) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="font-display text-2xl font-bold uppercase text-pavilion">
          This page didn't load
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Something went wrong while rendering this view. Try again or return to the live match.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="focus-ring inline-flex min-h-[44px] items-center justify-center rounded-md bg-primary px-5 text-sm font-bold text-primary-foreground hover:opacity-95"
          >
            Try again
          </button>
          <a
            href="/match/demo"
            className="focus-ring inline-flex min-h-[44px] items-center justify-center rounded-md border border-control bg-card px-5 text-sm font-bold text-foreground hover:bg-muted"
          >
            Live match
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: "Krikbuzz Live — Every ball. Every moment." },
      {
        name: "description",
        content:
          "Real-time cricket match centre with ball-by-ball commentary, Call the Over predictions, fan chat in The Stands, and contextual Ask the Match analysis.",
      },
      { name: "theme-color", content: "#123B30" },
      { property: "og:title", content: "Krikbuzz Live — Every ball. Every moment." },
      {
        property: "og:description",
        content: "Watch every delivery, call the next over, talk in The Stands, and ask the match.",
      },
      { property: "og:type", content: "website" },
    ],
    links: [
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700&family=Manrope:wght@400;500;600;700&display=swap",
      },
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
      { rel: "icon", href: "/favicon.ico", sizes: "any" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const [configProblems, setConfigProblems] = useState<string[] | null>(null);

  useEffect(() => {
    useAuthStore.getState().hydrate();
    const config = getAppConfig();
    if (!config.ok) {
      setConfigProblems(config.problems);
      return;
    }

    // Validate any restored session token against GET /api/auth/me (central 401 clears expired tokens).
    const token = useAuthStore.getState().token;
    if (token) {
      const controller = new AbortController();
      void loadService()
        .then((service) => service.me?.(controller.signal))
        .then((freshUser) => {
          if (freshUser && useAuthStore.getState().token === token) {
            useAuthStore.getState().setSession({ token, user: freshUser });
          }
        })
        .catch(() => {
          // 401 is handled centrally by createApiClient -> expireSession().
        });
      return () => controller.abort();
    }
    return undefined;
  }, []);

  if (configProblems !== null) {
    return <ConfigErrorScreen problems={configProblems} />;
  }

  return (
    <QueryClientProvider client={queryClient}>
      <SessionExpiredBanner />
      <Outlet />
      <AuthDialog />
    </QueryClientProvider>
  );
}
