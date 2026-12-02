// Shared, memoised runs so each test file builds the world once.

import { summarize, type Summary } from "../src/metrics.ts";
import type { PolicyConfig } from "../src/policy.ts";
import { run, type RunOutput } from "../src/simulate.ts";
import type { World } from "../src/types.ts";
import { buildWorld } from "../src/world.ts";

export const world: World = buildWorld();

const cache = new Map<string, { r: RunOutput; s: Summary }>();

export function runOf(cfg: PolicyConfig): { r: RunOutput; s: Summary } {
  const key = JSON.stringify(cfg);
  const hit = cache.get(key);
  if (hit) return hit;
  const r = run(world, cfg);
  const v = { r, s: summarize(r) };
  cache.set(key, v);
  return v;
}
