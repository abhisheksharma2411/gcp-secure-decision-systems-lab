# gcp-secure-decision-systems-lab

Runnable labs for decisions that must be made under a deadline, under
authorization constraints, or inside a reduced data boundary: real-time risk
scoring, enterprise retrieval, and payment-security scope.

Part of **Production Systems on Google Cloud**.

## Modules

| Module | Article | Proves |
|---|---|---|
| [`deadline-aware-fraud-decision`](modules/deadline-aware-fraud-decision) | 8 — Fraud Decisions Under 100 ms | A deadline is a budget that is spent by every component, and the fallback is chosen before it expires rather than after |
| [`authorization-aware-rag`](modules/authorization-aware-rag) | 10 — Production RAG That Does Not Leak Data | Authorization applied before retrieval rather than after, with an experiment measuring what a post-filter still leaks through ranking and counts |
| [`pci-aware-token-boundary`](modules/pci-aware-token-boundary) | 20 — Shrink the Cardholder Data Environment | Sensitive values are confined to an explicitly authorized boundary and replaced by a scope-reducing reference, with synthetic account numbers only |
| [`monitoring-coverage-proof`](modules/monitoring-coverage-proof) | 26 — Prove Every Transaction Was Monitored | Every booked transaction reached monitoring and was evaluated by the rule that claims it, checked against the ledger per code; alert volume misses most planted gaps |
| [`mule-network-graph`](modules/mule-network-graph) | 27 — Finding Money Mule Networks with Spanner Graph | Account-local graph queries find planted mule rings on the receiving side, with legitimate look-alikes, negative controls, an independent oracle, and a measure of what an hourly or nightly answer costs |
| [`account-takeover-defense`](modules/account-takeover-defense) | 34 — Stopping Account Takeover Without Locking Out Real Customers | Risk-based step-up, the strongest factor first, limited new-device sessions, held SMS recovery and an SMS gate, checked against security and friction claims together on a synthetic login stream with six planted attack classes, three baseline policies, eleven mutations and an independent oracle |

Further modules are added as their articles are written. Each module is
self-contained and exposes the same entry point:

```bash
cd modules/<module>
make verify
```

No cloud project, no credentials, no network. Every result is deterministic and
reproducible, and every modelling departure from real Google Cloud behaviour is
recorded in that module's `docs/MODEL.md`.
