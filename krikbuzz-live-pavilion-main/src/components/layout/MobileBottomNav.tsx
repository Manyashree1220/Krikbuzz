import { MessageSquare, Radio, Sparkles, Target } from "lucide-react";

import { cn } from "@/lib/utils";

export type MatchTab = "live" | "predict" | "leaderboard" | "chat" | "ask";

interface NavItem {
  tab: Exclude<MatchTab, "leaderboard">;
  label: string;
  icon: typeof Radio;
}

const ITEMS: readonly NavItem[] = [
  { tab: "live", label: "Live", icon: Radio },
  { tab: "predict", label: "Predict", icon: Target },
  { tab: "chat", label: "Chat", icon: MessageSquare },
  { tab: "ask", label: "Ask", icon: Sparkles },
];

/**
 * Persistent 4-item mobile bottom navigation. Leaderboard lives inside Predict.
 * Respects device safe-area insets and maintains ≥44px touch targets.
 */
export function MobileBottomNav({
  activeTab,
  onSelect,
}: {
  activeTab: MatchTab;
  onSelect: (tab: Exclude<MatchTab, "leaderboard">) => void;
}) {
  const effectiveTab: Exclude<MatchTab, "leaderboard"> =
    activeTab === "leaderboard" ? "predict" : activeTab;

  return (
    <nav
      aria-label="Match navigation"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card pb-(--safe-bottom) shadow-float lg:hidden"
    >
      <div className="mx-auto grid h-(--bottom-nav-h) max-w-lg grid-cols-4">
        {ITEMS.map(({ tab, label, icon: Icon }) => {
          const active = effectiveTab === tab;
          return (
            <button
              key={tab}
              type="button"
              onClick={() => onSelect(tab)}
              aria-current={active ? "page" : undefined}
              className={cn(
                "focus-ring relative flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[12px] font-semibold transition-colors",
                active ? "text-primary" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {active ? (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-4 top-0 h-[3px] rounded-b-sm bg-primary"
                />
              ) : null}
              <Icon className={cn("size-[18px]", active && "stroke-[2.5]")} aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
