/**
 * DEVELOPMENT PREVIEW DATA ONLY.
 * Fictional teams, players and fans used by the mock adapter. Nothing in this folder is
 * imported by production UI code, and the folder is not part of production bundles.
 */

export interface MockTeam {
  id: string;
  name: string;
  shortName: string;
  players: string[];
}

export const MOCK_TEAMS: [MockTeam, MockTeam] = [
  {
    id: "cch",
    name: "Coastal Chargers",
    shortName: "CCH",
    players: [
      "A. Venkat", "R. Dsouza", "K. Menon", "S. Iyer", "T. Fernando", "J. Mistry",
      "N. Pillai", "H. Qureshi", "V. Rao", "M. Lobo", "D. Shetty",
    ],
  },
  {
    id: "hhk",
    name: "Highland Hawks",
    shortName: "HHK",
    players: [
      "P. Thapa", "G. Negi", "L. Bisht", "O. Rana", "E. Chauhan", "U. Dogra",
      "B. Rawat", "C. Sood", "F. Katoch", "I. Pathania", "W. Gurung",
    ],
  },
];

export const MOCK_FANS = ["Aarav M.", "Priya S.", "Kabir R.", "Meera N.", "Dev P."] as const;

export const MOCK_CHAT_LINES = [
  "That over changed the mood completely.",
  "Field is up — expecting a big shot here.",
  "Bowling change coming, surely.",
  "Calling 6–10 for the next one.",
  "This pitch looks slow tonight.",
  "Strike rotation has been excellent.",
  "Need a wicket before this gets away.",
  "Who had 11+ for that over?",
  "Great running between the wickets.",
  "Tight lines from this end.",
];

export const MOCK_ABUSIVE_WORDS = ["idiot", "stupid", "trash", "hate you", "loser"];

type Kind = "dot" | "run" | "four" | "six" | "wicket" | "wide" | "no-ball";

const LINES: Record<Kind, string[]> = {
  dot: [
    "{bowler} hits a hard length and {batter} defends back down the pitch.",
    "Beaten outside off. {bowler} is finding some movement.",
    "Pushed straight to cover, no run available for {batter}.",
  ],
  run: [
    "{batter} works it into the gap and they take {runs}.",
    "Soft hands from {batter}, dropped into the off side for {runs}.",
    "Clipped off the pads by {batter}, {runs} to the total.",
  ],
  four: [
    "{batter} leans into the drive and it races away for four.",
    "Short and wide from {bowler}, cut hard by {batter} to the fence.",
    "Finds the gap at midwicket. Four more for {batter}.",
  ],
  six: [
    "{batter} clears the front leg and launches {bowler} over long-on for six.",
    "Picked up off the length and sent into the stands. Six for {batter}.",
  ],
  wicket: [
    "Gone! {bowler} gets the breakthrough and {batter} has to walk back.",
    "Edged and taken. {batter} departs, a big moment for {bowler}.",
  ],
  wide: ["Down the leg side from {bowler}, called wide.", "Too far outside off. Wide signalled."],
  "no-ball": ["{bowler} oversteps. No-ball, and the delivery will be bowled again."],
};

export function mockCommentary(kind: Kind, batter: string, bowler: string, runs: number): string {
  const options = LINES[kind];
  const line = options[Math.floor(Math.random() * options.length)] ?? options[0] ?? "";
  return line
    .replace("{batter}", batter)
    .replace("{bowler}", bowler)
    .replace("{runs}", runs === 1 ? "a single" : String(runs));
}
