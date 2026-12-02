// Shared shapes. Time is always an integer number of minutes since the start of
// the synthetic month (2027-03-01T00:00Z). Nothing in src/ reads a clock.

export type Factor = "passkey" | "totp" | "sms";

/** A second factor the step-up can fall back to when SMS is refused. */
export type StepUpFactor = Factor | "email";

export type AttackClass =
  | "A1" // bot-driven credential stuffing
  | "A2" // human-paced credential stuffing with leaked passwords
  | "A3" // phishing page that relays one-time codes in real time
  | "A4" // SIM swap, then SMS-based account recovery
  | "A5" // SMS pumping (toll fraud) through a phone-verification endpoint
  | "A6"; // remote-access scam on the customer's own device

/** Who is really acting. The policy never sees this; only the simulator and oracle do. */
export type Actor = { kind: "customer" } | { kind: "attacker"; attackId: string; cls: AttackClass };

/** Signals a risk service would return for one event. Directions differ on purpose. */
export interface LoginSignals {
  /** Bot score in the reCAPTCHA convention: 1.0 = very likely a human, 0.0 = very likely a bot. */
  botScore: number;
  /** Account-takeover risk in the Account defense convention: 1.0 = high risk, 0.0 = low risk. */
  atoRisk: number;
  /** Password defense verdict: these credentials appear in a known breach. */
  leaked: boolean;
}

export interface SmsSignals {
  botScore: number;
  /** SMS defense convention: 1.0 = high confidence of toll fraud, 0.0 = low. */
  smsTollRisk: number;
}

export interface Phone {
  number: string;
  region: string;
}

/**
 * How the actor knows the password it types. Resolved by the simulator against the
 * account's current password, never by the policy.
 */
export type Credential = "own" | "stuffed-correct" | "stuffed-wrong" | "phished" | "recovered";

export type WorldEvent =
  | {
      kind: "login";
      t: number;
      seq: number;
      account: string;
      actor: Actor;
      device: string;
      cred: Credential;
      signals: LoginSignals;
      /** Fixed uniform draw deciding whether a real customer completes a step-up, so every policy sees the same customer. */
      draw: number;
    }
  | { kind: "factor-change"; t: number; seq: number; account: string; actor: Actor; device: string; draw: number }
  | { kind: "payee-add"; t: number; seq: number; account: string; actor: Actor; device: string }
  | { kind: "recovery"; t: number; seq: number; account: string; actor: Actor; device: string; strongFactorAtHand: boolean }
  | { kind: "sms-request"; t: number; seq: number; actor: Actor; phone: Phone; signals: SmsSignals }
  | { kind: "sim-swap"; t: number; seq: number; account: string; actor: Actor };

export interface Customer {
  id: string;
  strong: "passkey" | "totp" | null;
  phone: Phone;
  /** SMS defense risk for this customer's own number; fixed so every policy sees the same number. */
  phoneTollRisk: number;
  homeDevice: string;
  loginsPerDay: number;
  /** The customer's password appears in a breach until they reset it. */
  leakedAtStart: boolean;
}

export interface PlantedAttack {
  attackId: string;
  cls: AttackClass;
  account: string | null; // A1/A2 attempts name one account; A5 names none
  /** A3: the window in which the phishing page can relay a typed code. */
  relayUntil?: number;
  /** A4: signals for the attacker's two logins after the recovery completes, drawn up front. */
  followUpRisk?: [number, number];
  /** A4: the attacker's device. */
  device?: string;
}

export interface World {
  seed: number;
  days: number;
  customers: Customer[];
  events: WorldEvent[];
  attacks: PlantedAttack[];
}

/** Price per SMS in US dollars by destination region (see docs/MODEL.md for provenance). */
export type PriceTable = Record<string, number>;
