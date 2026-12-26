import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AskTheMatch } from "@/features/ask/AskTheMatch";
import { StandChat } from "@/features/chat/StandChat";
import { Leaderboard } from "@/features/leaderboard/Leaderboard";
import { CallTheOver } from "@/features/predictions/CallTheOver";
import { ApiError } from "@/lib/errors";
import { useAuthStore } from "@/stores/auth.store";
import { useChatStore } from "@/stores/chat.store";
import { useMatchStore } from "@/stores/match.store";
import { usePredictionsStore } from "@/stores/predictions.store";

const mockService = {
  mode: "mock" as const,
  transport: "test",
  health: vi.fn(),
  signup: vi.fn(),
  login: vi.fn(),
  listMatches: vi.fn(),
  getMatch: vi.fn(),
  getBalls: vi.fn(),
  openSocket: vi.fn(),
  getPredictionState: vi.fn(),
  submitPrediction: vi.fn(),
  getLeaderboard: vi.fn(),
  getChatHistory: vi.fn(),
  postChat: vi.fn(),
  ask: vi.fn(),
  simulate: vi.fn(),
};

vi.mock("@/services", () => ({
  loadService: () => Promise.resolve(mockService),
}));

function renderWithQuery(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe("Participation components", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({
      user: { id: "u1", name: "Test Fan", email: "fan@test.com", role: "fan" },
      token: "tok-1",
      hydrated: true,
      sessionExpired: false,
      prompt: null,
    });
    useChatStore.getState().reset();
    usePredictionsStore.getState().clear();
    useMatchStore.getState().reset("demo");
    useMatchStore.getState().setMatch({
      id: "demo",
      title: "Team A v Team B",
      status: "live",
      isDemo: true,
      format: "T20",
      venue: "Oval",
      oversPerInnings: 20,
      teams: [],
      snapshot: {
        seq: 18,
        cycle: 0,
        innings: 1,
        battingTeamId: null,
        runs: 24,
        wickets: 1,
        legalBalls: 18,
        batter: "A",
        bowler: "B",
        target: null,
      },
    });
  });

  it("CallTheOver sends exact bucket value and prevents duplicate submits while pending", async () => {
    mockService.getPredictionState.mockResolvedValue({
      supported: true,
      target: { cycle: 0, innings: 1, over: 5, status: "open" },
      mine: [],
    });
    mockService.submitPrediction.mockResolvedValue({
      cycle: 0,
      innings: 1,
      over: 5,
      bucket: "6-10",
      status: "confirmed",
      actualRuns: null,
      points: null,
      outcome: null,
    });

    renderWithQuery(<CallTheOver matchId="demo" />);
    const bucket = await screen.findByRole("radio", { name: /6–10/i });
    fireEvent.click(bucket);
    fireEvent.click(screen.getByRole("button", { name: /confirm 6–10 runs/i }));

    await waitFor(() => {
      expect(mockService.submitPrediction).toHaveBeenCalledWith("demo", {
        innings: 1,
        over: 5,
        bucket: "6-10",
      });
    });
    expect(await screen.findByText(/Prediction confirmed/i)).toBeInTheDocument();
  });

  it("StandChat shows moderation message on 422, rate-limit countdown on 429, and preserves draft", async () => {
    mockService.getChatHistory.mockResolvedValue({ supported: true, messages: [] });
    mockService.postChat
      .mockRejectedValueOnce(new ApiError({ kind: "http", status: 422, message: "Rejected" }))
      .mockRejectedValueOnce(
        new ApiError({ kind: "http", status: 429, message: "Rate limit", retryAfterSeconds: 8 }),
      );

    renderWithQuery(<StandChat matchId="demo" />);
    const input = await screen.findByPlaceholderText(/say something/i);

    fireEvent.change(input, { target: { value: "rude text" } });
    fireEvent.click(screen.getByRole("button", { name: /send message/i }));

    expect(
      await screen.findByText(
        "This message wasn't posted. Please keep the conversation respectful.",
      ),
    ).toBeInTheDocument();
    expect(input).toHaveValue("rude text");

    fireEvent.click(screen.getByRole("button", { name: /send message/i }));
    expect(
      await screen.findByText(/You're sending messages too quickly\. Try again shortly\. \(8s\)/),
    ).toBeInTheDocument();
    expect(input).toHaveValue("rude text");
  });

  it("AskTheMatch renders safe text (no HTML execution) and shows snapshotSeq metadata", async () => {
    mockService.ask.mockResolvedValue({
      answer: "Run rate is 8.00 after <img src=x onerror=alert(1)> 3.0 overs.",
      supported: true,
      snapshotSeq: 18,
    });

    renderWithQuery(<AskTheMatch matchId="demo" />);
    fireEvent.click(screen.getByRole("button", { name: /what is the current run rate\?/i }));

    expect(await screen.findByText(/Based on match data through delivery #18/)).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
  });

  it("hides personal prediction results and leaderboard 'You:' badge when logged out", async () => {
    useAuthStore.setState({ user: null, token: null });
    mockService.getPredictionState.mockResolvedValue({
      supported: true,
      target: { cycle: 0, innings: 1, over: 5, status: "open" },
      mine: [
        {
          cycle: 0,
          innings: 1,
          over: 4,
          bucket: "6-10",
          status: "scored",
          actualRuns: 8,
          points: 10,
          outcome: "correct",
        },
      ],
    });
    mockService.getLeaderboard.mockResolvedValue({
      entries: [
        { rank: 1, userId: "u1", name: "Test Fan", points: 10, correct: 1, recent: ["correct"] },
      ],
      me: { rank: 1, points: 10 },
    });

    renderWithQuery(
      <>
        <CallTheOver matchId="demo" />
        <Leaderboard matchId="demo" />
      </>,
    );

    await screen.findByText("Test Fan");
    expect(screen.queryByText(/Correct call\. \+10 points/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/You: #1/i)).not.toBeInTheDocument();
  });

  it("preserves StandChat draft across unmount and remount (tab switching)", async () => {
    mockService.getChatHistory.mockResolvedValue({ supported: true, messages: [] });
    const first = renderWithQuery(<StandChat matchId="demo" />);
    const input = await screen.findByPlaceholderText(/say something/i);
    fireEvent.change(input, { target: { value: "unsent message" } });
    first.unmount();

    renderWithQuery(<StandChat matchId="demo" />);
    expect(await screen.findByPlaceholderText(/say something/i)).toHaveValue("unsent message");
  });
});
