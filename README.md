# gcp-secure-decision-systems-lab

Runnable labs for decisions that must be made under a deadline, under
authorization constraints, or inside a reduced data boundary: real-time risk
scoring, enterprise retrieval, and payment-security scope.

Part of **Production Systems on Google Cloud**.

## Modules

| Module | Article | Proves |
|---|---|---|
| [`authorization-aware-rag`](modules/authorization-aware-rag) | 10 | A post-retrieval filter withholds the document and still answers questions about it. Authorization before retrieval does not. |
| [`pci-aware-token-boundary`](modules/pci-aware-token-boundary) | 20 — Shrink the Cardholder Data Environment | Where account data may appear is derived from the connection graph, and every log, trace, message, export and backup is scanned for it after each run |

Further modules are added as their articles are written. Each module is
self-contained and exposes the same entry point:

```bash
cd modules/<module>
make verify
```

No cloud project, no credentials, no network. Every result is deterministic and
reproducible, and every modelling departure from real Google Cloud behaviour is
recorded in that module's `docs/MODEL.md`.
