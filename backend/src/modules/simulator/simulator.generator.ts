import { ExtraType } from '@prisma/client';
import { DeliveryInput, ScoreboardState } from '../balls/balls.types';

export interface TeamRoster {
  name: string;
  batters: string[];
  bowlers: string[];
}

export const DEMO_HOME_TEAM: TeamRoster = {
  name: 'Mumbai Strikers',
  batters: [
    'R. Sharma',
    'I. Kishan',
    'S. Yadav',
    'T. Varma',
    'H. Pandya',
    'T. David',
    'N. Wadhera',
    'P. Chawla',
    'J. Bumrah',
    'G. Coetzee',
    'A. Madhwal',
  ],
  bowlers: ['J. Bumrah', 'G. Coetzee', 'H. Pandya', 'P. Chawla', 'A. Madhwal'],
};

export const DEMO_AWAY_TEAM: TeamRoster = {
  name: 'Bengaluru Challengers',
  batters: [
    'V. Kohli',
    'F. du Plessis',
    'R. Patidar',
    'G. Maxwell',
    'C. Green',
    'D. Karthik',
    'M. Lomror',
    'W. Jacks',
    'M. Siraj',
    'Y. Dayal',
    'L. Ferguson',
  ],
  bowlers: ['M. Siraj', 'L. Ferguson', 'Y. Dayal', 'G. Maxwell', 'C. Green'],
};

interface WeightedOutcome {
  weight: number;
  build: (batter: string, bowler: string) => DeliveryInput;
}

const OUTCOMES: WeightedOutcome[] = [
  {
    weight: 26,
    build: (batter, bowler) => ({
      batter,
      bowler,
      runs: 0,
      extras: 0,
      extraType: ExtraType.NONE,
      wicket: false,
      commentary: `${bowler} to ${batter}, dot ball. Tight line on off stump.`,
    }),
  },
  {
    weight: 30,
    build: (batter, bowler) => ({
      batter,
      bowler,
      runs: 1,
      extras: 0,
      extraType: ExtraType.NONE,
      wicket: false,
      commentary: `${batter} works it into the gap for a quick single.`,
    }),
  },
  {
    weight: 12,
    build: (batter, bowler) => ({
      batter,
      bowler,
      runs: 2,
      extras: 0,
      extraType: ExtraType.NONE,
      wicket: false,
      commentary: `${batter} drives past extra cover and comes back for two.`,
    }),
  },
  {
    weight: 2,
    build: (batter, bowler) => ({
      batter,
      bowler,
      runs: 3,
      extras: 0,
      extraType: ExtraType.NONE,
      wicket: false,
      commentary: `Well placed into deep mid-wicket! Good running for three.`,
    }),
  },
  {
    weight: 10,
    build: (batter, bowler) => ({
      batter,
      bowler,
      runs: 4,
      extras: 0,
      extraType: ExtraType.NONE,
      wicket: false,
      commentary: `FOUR! ${batter} creams it through the covers off ${bowler}!`,
    }),
  },
  {
    weight: 5,
    build: (batter, bowler) => ({
      batter,
      bowler,
      runs: 6,
      extras: 0,
      extraType: ExtraType.NONE,
      wicket: false,
      commentary: `SIX! Massive strike by ${batter} over long-on!`,
    }),
  },
  {
    weight: 4,
    build: (batter, bowler) => ({
      batter,
      bowler,
      runs: 0,
      extras: 1,
      extraType: ExtraType.WIDE,
      wicket: false,
      commentary: `Wide ball! ${bowler} strays down the leg side.`,
    }),
  },
  {
    weight: 2,
    build: (batter, bowler) => ({
      batter,
      bowler,
      runs: 0,
      extras: 1,
      extraType: ExtraType.NO_BALL,
      wicket: false,
      commentary: `No ball! ${bowler} oversteps the popping crease.`,
    }),
  },
  {
    weight: 2,
    build: (batter, bowler) => ({
      batter,
      bowler,
      runs: 0,
      extras: 1,
      extraType: ExtraType.LEG_BYE,
      wicket: false,
      commentary: `Leg bye taken after deflection off ${batter}'s pad.`,
    }),
  },
  {
    weight: 1,
    build: (batter, bowler) => ({
      batter,
      bowler,
      runs: 0,
      extras: 1,
      extraType: ExtraType.BYE,
      wicket: false,
      commentary: `Beats the bat and the keeper concedes a bye.`,
    }),
  },
  {
    weight: 6,
    build: (batter, bowler) => ({
      batter,
      bowler,
      runs: 0,
      extras: 0,
      extraType: ExtraType.NONE,
      wicket: true,
      commentary: `WICKET! ${bowler} dismisses ${batter}! Huge roar from the crowd.`,
    }),
  },
];

const TOTAL_WEIGHT = OUTCOMES.reduce((sum, item) => sum + item.weight, 0);

/**
 * Generates a realistic cricket delivery using the current scoreboard state
 * to rotate batters on wickets and bowlers between overs.
 */
export function generateRealisticDelivery(
  state: ScoreboardState,
  homeTeam: TeamRoster = DEMO_HOME_TEAM,
  awayTeam: TeamRoster = DEMO_AWAY_TEAM,
  randomFn: () => number = Math.random,
): DeliveryInput {
  const battingTeam = state.innings % 2 === 1 ? homeTeam : awayTeam;
  const bowlingTeam = state.innings % 2 === 1 ? awayTeam : homeTeam;

  const overIndex = Math.floor(state.legalBalls / 6);
  const batterIndex = Math.min(state.totalWickets + (state.legalBalls % 2), battingTeam.batters.length - 1);
  const bowlerIndex = overIndex % bowlingTeam.bowlers.length;

  const batter = battingTeam.batters[batterIndex];
  const bowler = bowlingTeam.bowlers[bowlerIndex];

  const roll = randomFn() * TOTAL_WEIGHT;
  let cumulative = 0;

  for (const outcome of OUTCOMES) {
    cumulative += outcome.weight;
    if (roll < cumulative) {
      return outcome.build(batter, bowler);
    }
  }

  return OUTCOMES[0].build(batter, bowler);
}
