import { createFileRoute } from "@tanstack/react-router";

import { MatchesPage } from "@/features/matches/MatchesPage";

export const Route = createFileRoute("/matches")({
  head: () => ({
    meta: [
      { title: "Matches — Krikbuzz Live" },
      { name: "description", content: "Browse live and scheduled matches on Krikbuzz Live." },
    ],
  }),
  component: MatchesPage,
});
