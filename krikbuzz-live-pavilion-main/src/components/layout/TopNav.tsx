import { useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ListOrdered, LogOut, Radio, User as UserIcon } from "lucide-react";
import { Link, useRouterState } from "@tanstack/react-router";
import { lazy, Suspense, useEffect, useState } from "react";

import { Wordmark } from "@/components/brand/Wordmark";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { initials } from "@/lib/formatters";
import { cn } from "@/lib/utils";
import { getAppConfig } from "@/services/config";
import { useAuthStore } from "@/stores/auth.store";
import { usePredictionsStore } from "@/stores/predictions.store";

const DevPreviewControl = import.meta.env.DEV
  ? lazy(() =>
      import("@/features/dev/DevPreviewControl").then((m) => ({ default: m.DevPreviewControl })),
    )
  : null;

/**
 * Compact top navigation bar shared across match and discovery routes.
 * Keeps brand, Matches discovery, dev preview indicator (dev-only), and account controls
 * within a single 56px deep-green row.
 */
export function TopNav() {
  const queryClient = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const openPrompt = useAuthStore((s) => s.openPrompt);
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const [isMockDev, setIsMockDev] = useState(false);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const config = getAppConfig();
    if (config.ok && config.mode === "mock") setIsMockDev(true);
  }, []);

  const onMatches = pathname === "/matches";
  const onMatch = pathname.startsWith("/match/");

  const handleLogout = () => {
    logout();
    usePredictionsStore.getState().clear();
    queryClient.removeQueries({ queryKey: ["prediction-state"] });
    void queryClient.invalidateQueries({ queryKey: ["leaderboard"] });
  };

  return (
    <header className="sticky top-0 z-20 overflow-x-clip border-b border-pavilion-line bg-pavilion text-pavilion-foreground lg:static">
      <div className="mx-auto flex h-14 max-w-[1320px] items-center justify-between gap-2 px-3 sm:px-4 lg:px-8">
        <div className="flex min-w-0 items-center gap-3 sm:gap-6">
          <Link
            to="/match/$matchId"
            params={{ matchId: "demo" }}
            className="focus-ring-lime inline-flex min-h-[44px] shrink-0 items-center rounded-sm"
            aria-label="Krikbuzz Live home"
          >
            <Wordmark tone="dark" />
          </Link>

          <nav aria-label="Primary" className="hidden items-center gap-1 sm:flex">
            <Link
              to="/match/$matchId"
              params={{ matchId: "demo" }}
              className={cn(
                "focus-ring-lime inline-flex min-h-[44px] items-center gap-1.5 rounded-sm px-3 text-[13px] font-semibold transition-colors",
                onMatch
                  ? "text-lime"
                  : "text-pavilion-muted hover:bg-pavilion-raised hover:text-pavilion-foreground",
              )}
            >
              <Radio className="size-3.5" aria-hidden="true" />
              Live
            </Link>
            <Link
              to="/matches"
              className={cn(
                "focus-ring-lime inline-flex min-h-[44px] items-center rounded-sm px-3 text-[13px] font-semibold transition-colors",
                onMatches
                  ? "text-lime"
                  : "text-pavilion-muted hover:bg-pavilion-raised hover:text-pavilion-foreground",
              )}
            >
              Matches
            </Link>
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {import.meta.env.DEV && isMockDev && DevPreviewControl ? (
            <Suspense fallback={null}>
              <DevPreviewControl />
            </Suspense>
          ) : null}

          <Link
            to="/matches"
            aria-label="Browse matches"
            className={cn(
              "focus-ring-lime inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-sm px-2 text-[13px] font-semibold sm:hidden",
              onMatches
                ? "text-lime"
                : "text-pavilion-muted hover:bg-pavilion-raised hover:text-pavilion-foreground",
            )}
          >
            <ListOrdered className="size-[18px] shrink-0" aria-hidden="true" />
            <span className="sr-only">Matches</span>
          </Link>

          {user ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                className="focus-ring-lime inline-flex min-h-[44px] items-center gap-2 rounded-sm px-2 text-[13px] font-semibold text-pavilion-foreground transition-colors hover:bg-pavilion-raised"
                aria-label={`Account menu for ${user.name}`}
              >
                <span
                  aria-hidden="true"
                  className="inline-flex size-7 items-center justify-center rounded-full bg-pavilion-raised text-xs font-bold text-lime ring-1 ring-pavilion-line"
                >
                  {initials(user.name)}
                </span>
                <span className="hidden max-w-[120px] truncate sm:inline">{user.name}</span>
                <ChevronDown
                  className="hidden size-3.5 text-pavilion-muted sm:inline"
                  aria-hidden="true"
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="w-56 rounded-md border-border shadow-float"
              >
                <DropdownMenuLabel className="font-normal">
                  <p className="truncate text-sm font-bold text-foreground">{user.name}</p>
                  {user.email ? (
                    <p className="truncate text-xs text-muted-foreground">{user.email}</p>
                  ) : null}
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={handleLogout}
                  className="min-h-[40px] cursor-pointer gap-2 text-sm font-medium text-destructive focus:bg-wicket-soft focus:text-wicket"
                >
                  <LogOut className="size-4" aria-hidden="true" />
                  Log out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => openPrompt("login")}
                aria-label="Log in"
                className="focus-ring-lime inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-sm px-2 text-[13px] font-semibold text-pavilion-foreground transition-colors hover:bg-pavilion-raised sm:px-3"
              >
                <UserIcon className="size-[18px] sm:hidden" aria-hidden="true" />
                <span className="hidden sm:inline">Log in</span>
              </button>
              <button
                type="button"
                onClick={() => openPrompt("signup")}
                className="focus-ring-lime hidden min-h-[40px] items-center rounded-md bg-lime px-3.5 text-[13px] font-bold text-lime-foreground transition-opacity hover:opacity-90 sm:inline-flex"
              >
                Sign up
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
