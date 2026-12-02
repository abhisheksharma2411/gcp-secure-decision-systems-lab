// The decision policy. It sees what a login service would see: the scores a risk
// service returns, whether the device is one this account already trusts, and
// which factors the account has. It never sees who is really acting.
//
// One engine, configured four ways (three baselines and the design), so the
// comparison changes policy and nothing else. Mutations switch off one part of
// the design at a time; see tests/mutation.test.ts.

import type { Factor, LoginSignals, Phone, SmsSignals, StepUpFactor } from "./types.ts";

export type PolicyName = "password-only" | "sms-every-login" | "new-device-sms" | "risk-based";

export type Mutation =
  | "no-bot-gate"
  | "no-leaked-check"
  | "no-passkey-new-device"
  | "sms-ladder"
  | "no-fresh-limits"
  | "no-recovery-hold"
  | "sms-recovery-for-strong"
  | "no-sms-gate"
  | "no-assisted-fallback"
  | "inverted-scores"
  | "no-annotations"
  | "deny-all";

export const MUTATIONS: readonly Mutation[] = [
  "no-bot-gate",
  "no-leaked-check",
  "no-passkey-new-device",
  "sms-ladder",
  "no-fresh-limits",
  "no-recovery-hold",
  "sms-recovery-for-strong",
  "no-sms-gate",
  "no-assisted-fallback",
  "inverted-scores",
  "no-annotations",
];

export interface PolicyConfig {
  name: PolicyName;
  /** When a correct password still needs a second factor. */
  stepUp: "never" | "always" | "new-device" | "risk";
  /** Account-takeover risk at or above which the login steps up (risk mode only). */
  riskThreshold: number;
  /** Challenge when the bot score says "probably a script" (below BOT_FLOOR). */
  botGate: boolean;
  /** A correct password that appears in a breach forces a step-up and a reset. */
  leakedCheck: boolean;
  /** On a device the account does not yet trust, ask for the passkey if the account has one, whatever the risk score. */
  passkeyOnNewDevice: boolean;
  /** Which factor a step-up uses. */
  ladder: "strongest" | "sms-only";
  /** Second factor for changing phone, email or factors, and for a new payee. */
  sensitiveStepUp: "none" | "sms" | "strongest";
  /** A session on a device this account does not yet trust, verified by anything but a passkey, cannot make sensitive changes for this long. 0 = off. */
  freshSessionLimitHours: number;
  /** A device becomes trusted this long after its first successful login. */
  deviceTrustHours: number;
  /** An SMS or email code recovery takes effect after this hold, during which the owner is told and can cancel. 0 = immediate. */
  recoveryHoldHours: number;
  /** May an account that has a passkey or TOTP be recovered by an SMS code? */
  smsRecoveryForStrong: boolean;
  /** Hours an assisted recovery (identity check) takes. */
  assistedRecoveryHours: number;
  /** When a recovery code never arrives, offer the assisted route instead of a dead end. */
  assistedFallback: boolean;
  /** Region allowlist, SMS defense risk ceiling and per-number daily cap before any SMS is sent. */
  smsGate: boolean;
  /** Send annotations (PASSED_TWO_FACTOR / FAILED_TWO_FACTOR) back after each step-up. */
  annotate: boolean;
  /** Mutation hook: read every score as if 1.0 meant the same thing everywhere. */
  invertScores: boolean;
  /** Mutation hook: refuse everything (a blunt mutation the guards must reject). */
  denyAll: boolean;
}

/** Below this bot score (1.0 = human) the login is challenged: in practice the 0.1 and 0.3 levels. */
export const BOT_FLOOR = 0.5;
/** At or above this SMS defense risk (1.0 = toll fraud) the SMS is not sent. */
export const SMS_RISK_CEILING = 0.8;
export const SMS_PER_NUMBER_PER_DAY = 3;
export const SMS_ALLOWED_REGIONS: readonly string[] = ["GB", "IE"];
export const SESSION_MINUTES = 12 * 60;

const BASE: Omit<PolicyConfig, "name" | "stepUp" | "ladder" | "sensitiveStepUp"> = {
  riskThreshold: 0.7,
  botGate: false,
  leakedCheck: false,
  passkeyOnNewDevice: false,
  freshSessionLimitHours: 0,
  deviceTrustHours: 0,
  recoveryHoldHours: 0,
  smsRecoveryForStrong: true,
  assistedRecoveryHours: 72,
  assistedFallback: true,
  smsGate: false,
  annotate: false,
  invertScores: false,
  denyAll: false,
};

export function baseline(name: Exclude<PolicyName, "risk-based">): PolicyConfig {
  if (name === "password-only") return { ...BASE, name, stepUp: "never", ladder: "sms-only", sensitiveStepUp: "none" };
  if (name === "sms-every-login") return { ...BASE, name, stepUp: "always", ladder: "sms-only", sensitiveStepUp: "sms" };
  return { ...BASE, name, stepUp: "new-device", ladder: "sms-only", sensitiveStepUp: "sms" };
}

/** The design described in the article. */
export function design(overrides: Partial<PolicyConfig> = {}): PolicyConfig {
  return {
    ...BASE,
    name: "risk-based",
    stepUp: "risk",
    riskThreshold: 0.5,
    botGate: true,
    leakedCheck: true,
    passkeyOnNewDevice: true,
    ladder: "strongest",
    sensitiveStepUp: "strongest",
    freshSessionLimitHours: 24,
    deviceTrustHours: 24,
    recoveryHoldHours: 24,
    smsRecoveryForStrong: false,
    smsGate: true,
    annotate: true,
    ...overrides,
  };
}

export function mutate(cfg: PolicyConfig, m: Mutation): PolicyConfig {
  switch (m) {
    case "no-bot-gate":
      return { ...cfg, botGate: false };
    case "no-leaked-check":
      return { ...cfg, leakedCheck: false };
    case "no-passkey-new-device":
      return { ...cfg, passkeyOnNewDevice: false };
    case "sms-ladder":
      return { ...cfg, ladder: "sms-only", sensitiveStepUp: "sms" };
    case "no-fresh-limits":
      return { ...cfg, freshSessionLimitHours: 0 };
    case "no-recovery-hold":
      return { ...cfg, recoveryHoldHours: 0 };
    case "sms-recovery-for-strong":
      return { ...cfg, smsRecoveryForStrong: true };
    case "no-sms-gate":
      return { ...cfg, smsGate: false };
    case "no-assisted-fallback":
      return { ...cfg, assistedFallback: false };
    case "inverted-scores":
      return { ...cfg, invertScores: true };
    case "no-annotations":
      return { ...cfg, annotate: false };
    case "deny-all":
      return { ...cfg, denyAll: true };
  }
}

/** What the policy is allowed to know about the account. */
export interface AccountView {
  strong: "passkey" | "totp" | null;
  deviceTrusted: boolean;
}

/** Human-likelihood, 1.0 = human. The reCAPTCHA bot score already points this way. */
function humanLikelihood(cfg: PolicyConfig, botScore: number): number {
  return cfg.invertScores ? 1 - botScore : botScore;
}

/** Takeover risk, 1.0 = risky. Account defense's risk already points this way. */
function takeoverRisk(cfg: PolicyConfig, atoRisk: number): number {
  return cfg.invertScores ? 1 - atoRisk : atoRisk;
}

/** SMS toll-fraud risk, 1.0 = risky. SMS defense's risk already points this way. */
function tollRisk(cfg: PolicyConfig, smsTollRisk: number): number {
  return cfg.invertScores ? 1 - smsTollRisk : smsTollRisk;
}

export function challengeFirst(cfg: PolicyConfig, botScore: number): boolean {
  return cfg.botGate && humanLikelihood(cfg, botScore) < BOT_FLOOR;
}

export interface StepUpNeed {
  required: boolean;
  forceReset: boolean;
  reasons: string[];
}

export function stepUpNeed(cfg: PolicyConfig, view: AccountView, s: LoginSignals): StepUpNeed {
  const reasons: string[] = [];
  const forceReset = cfg.leakedCheck && s.leaked;
  if (forceReset) reasons.push("LEAKED_PASSWORD");
  if (cfg.stepUp === "always") reasons.push("EVERY_LOGIN");
  if (cfg.stepUp === "new-device" && !view.deviceTrusted) reasons.push("NEW_DEVICE");
  if (cfg.stepUp === "risk" && takeoverRisk(cfg, s.atoRisk) >= cfg.riskThreshold) reasons.push("ATO_RISK");
  if (cfg.passkeyOnNewDevice && !view.deviceTrusted && view.strong === "passkey") reasons.push("NEW_DEVICE_PASSKEY");
  return { required: reasons.length > 0, forceReset, reasons };
}

/** The factor a step-up asks for: the strongest the account has, or SMS. */
export function chooseFactor(cfg: PolicyConfig, strong: AccountView["strong"]): Factor {
  if (cfg.ladder === "strongest" && strong !== null) return strong;
  return "sms";
}

export function sensitiveFactor(cfg: PolicyConfig, strong: AccountView["strong"]): Factor | null {
  if (cfg.sensitiveStepUp === "none") return null;
  if (cfg.sensitiveStepUp === "strongest" && strong !== null) return strong;
  return "sms";
}

export type SessionClass = "full" | "limited";

export function sessionClass(cfg: PolicyConfig, deviceTrusted: boolean, verifiedWith: StepUpFactor | null): SessionClass {
  if (cfg.freshSessionLimitHours > 0 && !deviceTrusted && verifiedWith !== "passkey") return "limited";
  return "full";
}

export interface SmsVerdict {
  send: boolean;
  reason: "OK" | "BOT_CHALLENGE" | "REGION_NOT_ALLOWED" | "TOLL_RISK" | "NUMBER_CAP";
}

/** Before any SMS leaves: region policy, SMS defense risk, and a per-number daily cap. */
export function smsVerdict(cfg: PolicyConfig, phone: Phone, s: SmsSignals, sentToNumberToday: number): SmsVerdict {
  if (!cfg.smsGate) return { send: true, reason: "OK" };
  if (!SMS_ALLOWED_REGIONS.includes(phone.region)) return { send: false, reason: "REGION_NOT_ALLOWED" };
  if (tollRisk(cfg, s.smsTollRisk) >= SMS_RISK_CEILING) return { send: false, reason: "TOLL_RISK" };
  if (sentToNumberToday >= SMS_PER_NUMBER_PER_DAY) return { send: false, reason: "NUMBER_CAP" };
  return { send: true, reason: "OK" };
}

export type RecoveryRoute =
  | { route: "strong-factor" }
  | { route: "assisted"; holdMinutes: number }
  | { route: "code"; holdMinutes: number };

/**
 * Recovery is a login without the factor. If the requester still has a passkey or
 * TOTP device, rebind with it. If the account has one but the requester cannot use
 * it, an SMS code is not enough: go through an assisted (identity-checked) path.
 * Otherwise send a code, and make it take effect only after a hold.
 */
export function recoveryRoute(cfg: PolicyConfig, view: AccountView, strongFactorAtHand: boolean): RecoveryRoute {
  if (strongFactorAtHand && view.strong !== null) return { route: "strong-factor" };
  if (view.strong !== null && !cfg.smsRecoveryForStrong) return { route: "assisted", holdMinutes: cfg.assistedRecoveryHours * 60 };
  return { route: "code", holdMinutes: cfg.recoveryHoldHours * 60 };
}
