import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import type { MatchTab } from "@/components/layout/MobileBottomNav";
import { MatchCentrePage } from "@/features/matches/MatchCentrePage";

const searchSchema = z.object({
  tab: z.enum(["predict", "leaderboard", "chat", "ask"]).optional(),
});

export const Route = createFileRoute("/match/$matchId")({
  validateSearch: (search) => searchSchema.parse(search),
  head: ({ params }) => ({
    meta: [
      {
        title: `${params.matchId === "demo" ? "Live Match" : `Match ${params.matchId}`} — Krikbuzz Live`,
      },
      {
        name: "description",
        content:
          "Follow every delivery live, call the next over, chat in The Stands, and ask the match.",
      },
    ],
  }),
  component: MatchRouteComponent,
});

function MatchRouteComponent() {
  const { matchId } = Route.useParams();
  const { tab } = Route.useSearch();
  const navigate = Route.useNavigate();

  const activeTab: MatchTab = tab ?? "live";

  const handleTabChange = (next: MatchTab) => {
    void navigate({
      search: next === "live" ? {} : { tab: next },
      replace: true,
    });
  };

  return <MatchCentrePage matchId={matchId} activeTab={activeTab} onTabChange={handleTabChange} />;
}
