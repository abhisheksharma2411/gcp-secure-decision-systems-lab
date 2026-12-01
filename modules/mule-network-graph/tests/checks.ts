// Named checks that the mutation tests run under each deliberate breakage. Half
// are unit-sized (a hand-built graph), half are world-sized (the default world,
// firm view, online mode). A check that holds is "green".

import { detect, flaggedSet } from "../src/detect.ts";
import { falsePositivesByRole, ringOutcomes } from "../src/evaluate.ts";
import { buildGraph } from "../src/graph.ts";
import { DEFAULT_PARAMS as P, chainThrough, newSenders, passThrough, sharedDevice, type Mutation } from "../src/signals.ts";
import { HOUR } from "../src/types.ts";
import { buildWorld } from "../src/world.ts";
import { Tiny } from "./fixtures.ts";

export type CheckId =
  | "unit: money leaving after the hop window is not passed through"
  | "unit: known tenants are not new senders"
  | "unit: a hop before the payment it would forward is not a chain"
  | "unit: a sweep larger than the payment in is not a hop"
  | "unit: a device shared by three new accounts fires"
  | "world: no merchant is flagged"
  | "world: no letting agent is flagged"
  | "world: at most one payroll employer is flagged"
  | "world: both slow rings are missed"
  | "world: two of three shared-device rings are found";

const world = buildWorld();
const graph = buildGraph(world.observed, "firm");

const unit: Record<string, (m: Mutation) => boolean> = {
  "unit: money leaving after the hop window is not passed through": (m) => {
    const g = new Tiny().acct("m").acct("v", "X").acct("n", "X").pay("v", "m", 1000, 0).pay("m", "n", 950, 7 * HOUR).graph();
    return passThrough(g, "m", 8 * HOUR, P, m).fastValue === 0;
  },
  "unit: known tenants are not new senders": (m) => {
    const t = new Tiny().acct("l");
    for (const v of ["v1", "v2", "v3"]) t.acct(v, "X").know(v, "l").pay(v, "l", 800, 10);
    return newSenders(t.graph(), "l", 60, P, m).length === 0;
  },
  "unit: a hop before the payment it would forward is not a chain": (m) => {
    const g = new Tiny().acct("v", "X").acct("m1").acct("m2").acct("s", "X")
      .pay("m1", "m2", 1900, 0).pay("v", "m1", 2000, 60).pay("m2", "s", 600, 120).graph();
    return chainThrough(g, "m1", 180, P, m) === null;
  },
  "unit: a sweep larger than the payment in is not a hop": (m) => {
    const g = new Tiny().acct("c", "X").acct("shop").acct("own", "X").acct("next", "X")
      .pay("c", "shop", 40, 0).pay("shop", "own", 3000, 60).pay("own", "next", 2900, 120).graph();
    return chainThrough(g, "shop", 180, P, m) === null;
  },
  "unit: a device shared by three new accounts fires": (m) => {
    const t = new Tiny().acct("a", "R", 0, -30).acct("b", "R", 0, -40).acct("c", "R", 0, -50);
    for (const x of ["a", "b", "c"]) t.device(x, "d1");
    return sharedDevice(t.graph(), "a", 0, P, m) === "d1";
  },
};

const cache = new Map<Mutation, Set<string>>();
const flagged = (m: Mutation): Set<string> => {
  const hit = cache.get(m);
  if (hit) return hit;
  const f = flaggedSet(detect(graph, "online", P, m));
  cache.set(m, f);
  return f;
};

const worldChecks: Record<string, (m: Mutation) => boolean> = {
  "world: no merchant is flagged": (m) => falsePositivesByRole(world.truth, flagged(m)).merchant === 0,
  "world: no letting agent is flagged": (m) => falsePositivesByRole(world.truth, flagged(m))["letting-agent"] === 0,
  "world: at most one payroll employer is flagged": (m) => falsePositivesByRole(world.truth, flagged(m)).payroll <= 1,
  "world: both slow rings are missed": (m) =>
    ringOutcomes(world.observed, world.truth, flagged(m)).filter((o) => o.pattern === "slow" && o.found).length === 0,
  "world: two of three shared-device rings are found": (m) =>
    ringOutcomes(world.observed, world.truth, flagged(m)).filter((o) => o.pattern === "shared-device" && o.found).length === 2,
};

export const CHECKS: Record<CheckId, (m: Mutation) => boolean> = { ...unit, ...worldChecks } as Record<CheckId, (m: Mutation) => boolean>;
export const CHECK_IDS = Object.keys(CHECKS) as CheckId[];

export function reddened(m: Mutation): CheckId[] {
  return CHECK_IDS.filter((id) => !CHECKS[id](m));
}
