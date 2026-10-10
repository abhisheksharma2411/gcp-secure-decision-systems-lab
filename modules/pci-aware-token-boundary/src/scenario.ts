// One payment, run through both estates, with everything it emits collected.
//
// The scenario is deliberately ordinary: a customer submits a payment form, a
// fraud check runs, the charge is sent to an acquirer, the acquirer call fails
// once and the message lands in a dead-letter topic, an engineer opens a
// support view, and an overnight job exports the day's transactions.
//
// Every step is a place an account number can leave by accident.

import { createHash } from "node:crypto";

import { ArtifactSink, SafeEmitter, SinkFilteredEmitter, STRICT } from "./redaction.ts";
import { KeyEncryptionKey } from "./kms.ts";
import { VaultTokenizer } from "./tokenizer.ts";
import { assertSynthetic, syntheticAccountNumber, truncate } from "./synthetic.ts";
import { surfacesFromArtifacts, escapeReport, type EscapeReport } from "./escape.ts";
import { T0 } from "./fixtures.ts";

export type Design = "WIDE" | "NARROW";

export interface RunOutcome {
  readonly design: Design;
  readonly accountNumber: string;
  readonly sink: ArtifactSink;
  readonly escape: EscapeReport;
  readonly componentsThatSawAccountData: string[];
}

/**
 * The obvious design. The account number travels with the payment because
 * every downstream step was written to take a payment, and the request body
 * is logged because that is what makes an incident debuggable.
 */
function runWide(accountNumber: string): RunOutcome {
  const sink = new ArtifactSink();
  // Filtering at the sink rather than redacting before the write.
  const emitter = new SinkFilteredEmitter(sink, ["pan"]);
  const saw: string[] = [];

  saw.push("checkout-web");
  emitter.emit("log", "checkout-web", "cde", {
    event: "payment.submitted",
    pan: accountNumber,
    requestBody: `{"amount":4200,"pan":"${accountNumber}"}`,
  });

  saw.push("order-service");
  emitter.emit("trace", "order-service", "cde", {
    span: "charge",
    "payment.instrument": accountNumber,
  });

  saw.push("fraud-scoring");
  emitter.emit("message", "fraud-scoring", "cde", {
    topic: "fraud.requests",
    body: Buffer.from(accountNumber, "utf8").toString("base64"),
  });

  emitter.emit("error_report", "order-service", "cde", {
    message: "acquirer timeout",
    context: `charge failed for ${accountNumber.replace(/(.{4})(?=.)/g, "$1 ")}`,
  });

  emitter.emit("dead_letter", "order-service", "cde", {
    topic: "fraud.requests.dlq",
    body: Buffer.from(accountNumber, "utf8").toString("base64"),
    deliveryAttempt: "5",
  });

  saw.push("analytics-export");
  emitter.emit("analytics_export", "analytics-export", "untrusted", {
    row: `2026-03-03,4200,${accountNumber}`,
    // "We hash it, so it is not sensitive." The space of account numbers is
    // small enough to enumerate, so an unsalted digest is a lookup key.
    joinKey: createHash("sha256").update(accountNumber).digest("hex"),
  });

  saw.push("support-console");
  emitter.emit("support_view", "support-console", "connected", {
    displayAccount: accountNumber,
    // A deep link somebody pasted into a ticket.
    lookupUrl: `https://support.internal.invalid/card?q=${encodeURIComponent(accountNumber.replace(/(.{4})(?=.)/g, "$1 "))}`,
  });

  emitter.emit("backup", "order-service", "cde", {
    table: "payments",
    row: `{"amount":4200,"pan":"${accountNumber}"}`,
  });

  // What the sink kept, plus what the logging API received before the sink
  // filter ran. The second set is the one people forget they have.
  const surfaces = [
    ...surfacesFromArtifacts(sink.artifacts),
    ...emitter.received.map((a) => ({
      kind: `received:${a.kind}`,
      component: a.component,
      zone: a.zone,
      fields: a.fields,
    })),
  ];

  return {
    design: "WIDE",
    accountNumber,
    sink,
    escape: escapeReport(surfaces, [accountNumber], []),
    componentsThatSawAccountData: [...new Set(saw)].sort(),
  };
}

/**
 * The same business behaviour with the account number replaced at the first
 * component that touches it. Everything downstream carries a reference.
 */
function runNarrow(accountNumber: string): RunOutcome {
  const sink = new ArtifactSink();
  const emitter = new SafeEmitter(sink, STRICT);
  const kek = new KeyEncryptionKey("projects/pay-security/keys/pan-kek", T0);
  const tokenizer = new VaultTokenizer(kek, T0);

  const token = tokenizer.tokenize(accountNumber);
  const display = tokenizer.truncatedFor(token);

  // The one component that sees the raw value. Its own log line carries the
  // token and the truncated form, never the value it was handed.
  emitter.emit("log", "token-service", "cde", {
    event: "token.issued",
    token: token.value,
    displayAccount: display,
  });

  emitter.emit("log", "checkout-web", "connected", {
    event: "payment.submitted",
    token: token.value,
    requestBody: `{"amount":4200,"pan":"${accountNumber}"}`, // redacted before the write
  });

  emitter.emit("trace", "order-service", "connected", {
    span: "charge",
    "payment.instrument": token.value,
  });

  emitter.emit("message", "fraud-scoring", "untrusted", {
    topic: "fraud.requests",
    body: Buffer.from(token.value, "utf8").toString("base64"),
  });

  emitter.emit("error_report", "order-service", "connected", {
    message: "acquirer timeout",
    context: `charge failed for ${token.value}`,
  });

  emitter.emit("dead_letter", "order-service", "connected", {
    topic: "fraud.requests.dlq",
    body: Buffer.from(token.value, "utf8").toString("base64"),
    deliveryAttempt: "5",
  });

  emitter.emit("analytics_export", "analytics-export", "untrusted", {
    row: `2026-03-03,4200,${token.value}`,
  });

  emitter.emit("support_view", "support-console", "untrusted", {
    displayAccount: display,
  });

  emitter.emit("backup", "order-service", "connected", {
    table: "payments",
    row: `{"amount":4200,"token":"${token.value}"}`,
  });

  return {
    design: "NARROW",
    accountNumber,
    sink,
    escape: escapeReport(surfacesFromArtifacts(sink.artifacts), [accountNumber], []),
    componentsThatSawAccountData: ["token-service"],
  };
}

export function run(design: Design, seed = 7): RunOutcome {
  const accountNumber = assertSynthetic(syntheticAccountNumber(seed));
  return design === "WIDE" ? runWide(accountNumber) : runNarrow(accountNumber);
}

/** The widest display form, for anything that needs to show a customer which card. */
export { truncate };
