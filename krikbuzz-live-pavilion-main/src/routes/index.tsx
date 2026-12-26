import { createFileRoute, redirect } from "@tanstack/react-router";

/** Evaluators and fans land straight inside the live match centre — no marketing page. */
export const Route = createFileRoute("/")({
  beforeLoad: () => {
    throw redirect({ to: "/match/$matchId", params: { matchId: "demo" } });
  },
  component: () => null,
});
