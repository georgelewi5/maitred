import type { TrustLevel } from "./registry.js";

const START = { signed: 70, network: 60, claimed: 40, unknown: 40 };
const CHANGE = { observe: 0, clean: 0.05, ok: 0.5, abuse: -15, rate: -2, blocked: -4, early: -5 };
export type Reputation = { score: number; updatedAt: number };
export type ReputationEvent = keyof typeof CHANGE;

export function updateReputation(
  previous: Reputation | undefined,
  trustLevel: TrustLevel,
  event: ReputationEvent,
  halfLifeHours: number,
  now = Date.now(),
): Reputation {
  const start = START[trustLevel];
  const elapsedHours = previous ? Math.max(0, now - previous.updatedAt) / 3600000 : 0;
  // Old mistakes fade towards the identity's starting score rather than towards perfect trust.
  const score = start + ((previous?.score ?? start) - start) * 0.5 ** (elapsedHours / halfLifeHours);
  return { score: Math.max(0, Math.min(100, score + CHANGE[event])), updatedAt: now };
}
