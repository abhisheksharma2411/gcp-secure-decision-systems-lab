// Tiny hand-built graphs for the unit tests. Every number here is chosen by hand
// so the expected answer can be checked with a pencil.

import { buildGraph, type Graph, type View } from "../src/graph.ts";
import { pairKey, type Account, type DeviceLink, type Observed, type Payment } from "../src/types.ts";

export class Tiny {
  accounts: Account[] = [];
  payments: Payment[] = [];
  deviceLinks: DeviceLink[] = [];
  knownPairs = new Set<string>();

  acct(id: string, firm: "R" | "X" = "R", openingBalance = 0, openedDay = -1000): this {
    this.accounts.push({ id, firm, kind: "personal", openedDay, openingBalance });
    return this;
  }

  pay(from: string, to: string, pounds: number, at: number): this {
    this.payments.push({ id: `p-${String(this.payments.length).padStart(4, "0")}`, from, to, amount: Math.round(pounds * 100), at });
    return this;
  }

  know(from: string, to: string): this {
    this.knownPairs.add(pairKey(from, to));
    return this;
  }

  device(account: string, device: string, at = -100): this {
    this.deviceLinks.push({ account, device, at });
    return this;
  }

  observed(): Observed {
    return {
      accounts: this.accounts,
      payments: [...this.payments].sort((a, b) => a.at - b.at),
      deviceLinks: this.deviceLinks,
      knownPairs: this.knownPairs,
    };
  }

  graph(view: View = "consortium"): Graph {
    return buildGraph(this.observed(), view);
  }
}
