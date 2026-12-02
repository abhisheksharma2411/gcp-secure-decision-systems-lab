// Unit tests of the policy's parts, including the three score directions.

import { test } from "node:test";
import assert from "node:assert/strict";
import { BOT_FLOOR, SMS_RISK_CEILING, baseline, challengeFirst, chooseFactor, design, mutate, recoveryRoute, sessionClass, smsVerdict, stepUpNeed } from "../src/policy.ts";

const d = design();
const gb = { number: "SYN-GB-1", region: "GB" };

test("bot score: 1.0 means human, so a low score is challenged and a high one is not", () => {
  assert.equal(challengeFirst(d, 0.1), true);
  assert.equal(challengeFirst(d, 0.3), true);
  assert.equal(challengeFirst(d, 0.9), false);
  assert.ok(BOT_FLOOR > 0.3 && BOT_FLOOR < 0.7);
});

test("account-takeover risk: 1.0 means risky, so a high score steps up and a low one does not", () => {
  const view = { strong: null, deviceTrusted: true } as const;
  assert.equal(stepUpNeed(d, view, { botScore: 0.9, atoRisk: 0.9, leaked: false }).required, true);
  assert.equal(stepUpNeed(d, view, { botScore: 0.9, atoRisk: 0.1, leaked: false }).required, false);
});

test("SMS defense risk: 1.0 means toll fraud, so a high score blocks the SMS", () => {
  assert.equal(smsVerdict(d, gb, { botScore: 0.9, smsTollRisk: 0.95 }, 0).reason, "TOLL_RISK");
  assert.equal(smsVerdict(d, gb, { botScore: 0.9, smsTollRisk: 0.05 }, 0).send, true);
  assert.ok(SMS_RISK_CEILING > 0.5);
});

test("inverted-scores mutation really flips all three directions", () => {
  const m = mutate(d, "inverted-scores");
  assert.equal(challengeFirst(m, 0.9), true);
  assert.equal(stepUpNeed(m, { strong: null, deviceTrusted: true }, { botScore: 0.9, atoRisk: 0.1, leaked: false }).required, true);
  assert.equal(smsVerdict(m, gb, { botScore: 0.9, smsTollRisk: 0.05 }, 0).reason, "TOLL_RISK");
});

test("a breached password forces a step-up and a reset even at low risk", () => {
  const n = stepUpNeed(d, { strong: null, deviceTrusted: true }, { botScore: 0.9, atoRisk: 0.05, leaked: true });
  assert.deepEqual([n.required, n.forceReset], [true, true]);
});

test("an untrusted device asks for the passkey whatever the risk, and only if the account has one", () => {
  assert.deepEqual(stepUpNeed(d, { strong: "passkey", deviceTrusted: false }, { botScore: 0.9, atoRisk: 0.05, leaked: false }).reasons, ["NEW_DEVICE_PASSKEY"]);
  assert.equal(stepUpNeed(d, { strong: "totp", deviceTrusted: false }, { botScore: 0.9, atoRisk: 0.05, leaked: false }).required, false);
});

test("the factor ladder picks the strongest factor; the SMS-only ladder never does", () => {
  assert.equal(chooseFactor(d, "passkey"), "passkey");
  assert.equal(chooseFactor(d, "totp"), "totp");
  assert.equal(chooseFactor(d, null), "sms");
  assert.equal(chooseFactor(baseline("sms-every-login"), "passkey"), "sms");
});

test("a new device verified by anything but a passkey gets a limited session", () => {
  assert.equal(sessionClass(d, false, "sms"), "limited");
  assert.equal(sessionClass(d, false, "totp"), "limited");
  assert.equal(sessionClass(d, false, null), "limited");
  assert.equal(sessionClass(d, false, "passkey"), "full");
  assert.equal(sessionClass(d, true, null), "full");
  assert.equal(sessionClass(baseline("password-only"), false, null), "full");
});

test("the SMS gate refuses unlisted regions and caps each number per day", () => {
  assert.equal(smsVerdict(d, { number: "SYN-XX-1", region: "XX" }, { botScore: 0.9, smsTollRisk: 0.0 }, 0).reason, "REGION_NOT_ALLOWED");
  assert.equal(smsVerdict(d, gb, { botScore: 0.9, smsTollRisk: 0.0 }, 3).reason, "NUMBER_CAP");
  assert.equal(smsVerdict(baseline("password-only"), { number: "SYN-XX-1", region: "XX" }, { botScore: 0.1, smsTollRisk: 1 }, 99).send, true);
});

test("recovery: a strong factor at hand rebinds; a strong account without it goes assisted; SMS-only waits", () => {
  assert.deepEqual(recoveryRoute(d, { strong: "passkey", deviceTrusted: true }, true), { route: "strong-factor" });
  assert.deepEqual(recoveryRoute(d, { strong: "passkey", deviceTrusted: true }, false), { route: "assisted", holdMinutes: 72 * 60 });
  assert.deepEqual(recoveryRoute(d, { strong: null, deviceTrusted: true }, false), { route: "code", holdMinutes: 24 * 60 });
  assert.deepEqual(recoveryRoute(baseline("password-only"), { strong: "passkey", deviceTrusted: true }, false), { route: "code", holdMinutes: 0 });
});
