// The synthetic world is what every other result stands on, so it is tested
// first: it is deterministic, every planted thing is really there, and the
// planted evasion really evades.

import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_CONFIG, buildWorld } from "../src/world.ts";
import { HOUR, WINDOW_END } from "../src/types.ts";

const w = buildWorld();
const o = w.observed;
const firm = new Set(o.accounts.filter((a) => a.firm === "R").map((a) => a.id));
const byId = new Map(o.payments.map((p) => [p.id, p]));

test("world: two builds with the same seed are identical", () => {
  const again = buildWorld();
  assert.equal(JSON.stringify(again.observed.payments), JSON.stringify(o.payments));
  assert.equal(JSON.stringify(again.observed.accounts), JSON.stringify(o.accounts));
  assert.deepEqual([...again.observed.knownPairs].sort(), [...o.knownPairs].sort());
});

test("world: a different seed gives a different world", () => {
  const other = buildWorld({ ...DEFAULT_CONFIG, seed: 28 });
  assert.notEqual(JSON.stringify(other.observed.payments.slice(0, 50)), JSON.stringify(o.payments.slice(0, 50)));
});

test("world: the configured number of rings, and every ring has at least one account at the firm", () => {
  const n = Object.values(DEFAULT_CONFIG.rings).reduce((s, x) => s + x, 0);
  assert.equal(w.truth.rings.length, n);
  for (const r of w.truth.rings) assert.ok(r.members.some((m) => firm.has(m)), r.id);
});

test("world: every planted victim and cash-out payment exists in the ledger, inside the window", () => {
  for (const r of w.truth.rings) {
    assert.ok(r.victimPayments.length > 0, r.id);
    for (const id of [...r.victimPayments, ...r.cashOutPayments]) {
      const p = byId.get(id);
      assert.ok(p, id);
      assert.ok(p.at >= 0 && p.at < WINDOW_END);
    }
  }
});

test("world: victim payments go into ring members; cash-out payments come out of ring members", () => {
  for (const r of w.truth.rings) {
    const m = new Set(r.members);
    for (const id of r.victimPayments) assert.ok(m.has((byId.get(id) ?? { to: "" }).to));
    for (const id of r.cashOutPayments) assert.ok(m.has((byId.get(id) ?? { from: "" }).from));
  }
});

test("world: no account is both a mule and a legitimate role", () => {
  for (const id of w.truth.muleOf.keys()) assert.equal(w.truth.roleOf.has(id), false, id);
});

test("world: slow rings really are slow - every payment out of a slow mule leaves 26+ hours after a payment in that could fund it", () => {
  // A slow mule can forward an old parcel minutes after a new one arrives, so the
  // property is per parcel: some earlier inbound, at least as large, 26 hours before.
  for (const r of w.truth.rings.filter((x) => x.pattern === "slow")) {
    for (const m of r.members) {
      const ins = o.payments.filter((p) => p.to === m);
      for (const x of o.payments.filter((p) => p.from === m)) {
        assert.ok(ins.some((i) => x.at - i.at >= 26 * HOUR && i.amount >= x.amount), `${r.id} ${m} ${x.id}`);
      }
    }
  }
});

test("world: shared-device rings really share a device among the firm's mule accounts", () => {
  for (const r of w.truth.rings.filter((x) => x.pattern === "shared-device")) {
    const atFirm = r.members.filter((m) => firm.has(m));
    const devices = new Map<string, number>();
    for (const l of o.deviceLinks) if (atFirm.includes(l.account)) devices.set(l.device, (devices.get(l.device) ?? 0) + 1);
    assert.ok([...devices.values()].some((n) => n >= atFirm.length), r.id);
  }
});

test("world: fast organisers exist and are legitimate", () => {
  assert.ok(w.truth.fastOrganisers.size > 0);
  for (const id of w.truth.fastOrganisers) assert.equal(w.truth.roleOf.get(id), "organiser");
});
