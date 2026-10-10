// Two estates with the same business behaviour and different data boundaries.
//
// WIDE is not a strawman. It is what you get by building the obvious thing:
// one service receives the payment form, passes the account number to whatever
// needs to act on a payment, and logs the request body because that is what
// makes an incident debuggable.
//
// NARROW moves one decision earlier — the account number is replaced by a
// reference at the first component that touches it — and changes nothing else
// about what the business does.

import type { Boundary, Component, Connection } from "./types.ts";
import type { EgressRule } from "./boundary.ts";

function c(
  id: string,
  project: string,
  zone: Component["zone"],
  holds: Component["holds"],
  opts: Partial<Pick<Component, "providesSecurityServices" | "canDeployToCde">> = {},
): Component {
  return {
    id,
    project,
    zone,
    holds,
    providesSecurityServices: opts.providesSecurityServices ?? false,
    canDeployToCde: opts.canDeployToCde ?? false,
  };
}

function edge(from: string, to: string, direction: Connection["direction"], carries: Connection["carries"]): Connection {
  return { from, to, direction, carries };
}

const SHARED: Component[] = [
  c("key-management", "pay-security", "cde", "NONE", { providesSecurityServices: true }),
  c("audit-sink", "pay-audit", "connected", "NONE", { providesSecurityServices: true }),
  c("build-pipeline", "pay-build", "connected", "NONE", { canDeployToCde: true }),
];

export const WIDE: Boundary = {
  components: [
    ...SHARED,
    c("checkout-web", "pay-app", "cde", "ACCOUNT_NUMBER"),
    c("order-service", "pay-app", "cde", "ACCOUNT_NUMBER"),
    c("fraud-scoring", "pay-app", "cde", "ACCOUNT_NUMBER"),
    c("analytics-export", "pay-analytics", "untrusted", "ACCOUNT_NUMBER"),
    c("support-console", "pay-app", "connected", "ACCOUNT_NUMBER"),
    c("session-store", "pay-app", "connected", "NONE"),
    c("catalog-service", "shop-app", "untrusted", "NONE"),
  ],
  connections: [
    edge("checkout-web", "order-service", "READ_WRITE", "ACCOUNT_NUMBER"),
    edge("order-service", "fraud-scoring", "READ_WRITE", "ACCOUNT_NUMBER"),
    edge("order-service", "analytics-export", "WRITE", "ACCOUNT_NUMBER"),
    edge("support-console", "order-service", "READ", "ACCOUNT_NUMBER"),
    edge("checkout-web", "session-store", "READ_WRITE", "NONE"),
    edge("catalog-service", "session-store", "READ_WRITE", "NONE"),
    edge("order-service", "audit-sink", "WRITE", "NONE"),
    edge("checkout-web", "key-management", "READ", "NONE"),
  ],
};

export const NARROW: Boundary = {
  components: [
    ...SHARED,
    // Two components see an account number, not one. The hosted payment field
    // is served from the boundary's own project and the customer's browser
    // posts to it directly; the checkout page never receives the digits. The
    // field is the component people forget when they count.
    c("payment-fields", "pay-cde", "cde", "ACCOUNT_NUMBER"),
    c("token-service", "pay-cde", "cde", "ACCOUNT_NUMBER"),
    c("checkout-web", "pay-app", "connected", "TOKEN"),
    c("order-service", "pay-app", "connected", "TOKEN"),
    c("fraud-scoring", "pay-app", "untrusted", "TOKEN"),
    c("analytics-export", "pay-analytics", "untrusted", "TOKEN"),
    c("support-console", "pay-app", "untrusted", "TRUNCATED"),
    c("session-store", "pay-app", "untrusted", "NONE"),
    c("catalog-service", "shop-app", "untrusted", "NONE"),
  ],
  connections: [
    edge("payment-fields", "token-service", "WRITE", "ACCOUNT_NUMBER"),
    // The checkout page configures the hosted field — amount, session, locale —
    // and that connection is the reason it stays in scope.
    edge("checkout-web", "payment-fields", "WRITE", "NONE"),
    edge("checkout-web", "order-service", "READ_WRITE", "TOKEN"),
    edge("order-service", "fraud-scoring", "READ_WRITE", "TOKEN"),
    edge("order-service", "analytics-export", "WRITE", "TOKEN"),
    edge("support-console", "order-service", "READ", "TRUNCATED"),
    edge("checkout-web", "session-store", "READ_WRITE", "NONE"),
    edge("catalog-service", "session-store", "READ_WRITE", "NONE"),
    edge("token-service", "audit-sink", "WRITE", "NONE"),
    edge("token-service", "key-management", "READ", "NONE"),
  ],
};

/** Default deny. Only these destinations are reachable from inside. */
export const EGRESS_RULES: readonly EgressRule[] = [
  { fromComponent: "token-service", toDestination: "acquirer.example" },
  { fromComponent: "token-service", toDestination: "key-management" },
  { fromComponent: "token-service", toDestination: "audit-sink" },
];

export const T0 = Date.UTC(2026, 2, 3, 9, 0, 0);
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
