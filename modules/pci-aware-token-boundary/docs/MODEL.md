# What this model is, and every way it is not Google Cloud

This module is a local model. It runs with no cloud project, no credentials and
no network. It cannot demonstrate that any Google Cloud product behaves as its
documentation says. It demonstrates what follows *if* the documented behaviour
is implemented, which is a weaker and more honest claim.

Nothing here is a compliance control, a compliance assessment, or advice about
what any regulation requires.

---

## The synthetic-account-number gate: what it does and does not prevent

`src/synthetic.ts` is the gate every entry point calls before it touches a
value. Two rules, in order: refuse anything whose leading digits match a live
issuer family, then refuse anything outside this lab's documented test prefix.

**It does prevent:**

- a real card number pasted into a fixture, a test, a script argument or a
  README, because the live-issuer check fires on the leading digits alone;
- a *mistyped* real card number, which fails a mod-10 check and is still real
  data — the issuer check runs before any checksum is consulted;
- a *truncated* real card number, such as the first eight digits pasted into a
  bug report, because the issuer check runs before the length check;
- an account number literal reaching the repository, because every synthetic
  value is assembled at run time and `tests/synthetic.test.ts` S11 fails the
  build if any 12-to-19 digit run appears anywhere in the module's source;
- a synthetic account number reaching a log, trace, message, dead-letter
  payload, export, backup, support view or generated file, because
  `make escape-scan` scans all of them in eight encodings and exits non-zero on
  any finding.

**It does not prevent:**

- **a real card from an issuer range not in the table.** The table lists the
  major networks. A private-label or regional range that starts with a digit
  the table does not cover reaches the allow-list check, where it is refused
  for being outside the test prefix — so the value is still refused, but the
  error message will say the wrong thing.
- **a real card number that happens to start with this lab's test prefix.**
  The prefix is not assigned to any issuer, which is why it was chosen, but
  "not currently assigned" is not a guarantee about the future.
- **any sensitive value that is not an account number.** Expiry dates,
  cardholder names, security codes, bank account numbers and national
  identifiers all pass the gate untouched. The gate knows one shape.
- **account data arriving through a channel that does not call the gate.** The
  gate is a function. A future contributor who reads a value and does not call
  it has bypassed it, and only the escape scan and the secret scan would notice,
  and only if the value reached a scanned surface.
- **anything at all about a real deployment.** This gate protects a public
  repository from receiving data it should never receive. It is not a control
  you could point at in a real cardholder data environment.

If you believe real card data has reached this repository, treat it as an
incident: do not push, do not open an issue containing the value, and destroy
the working copy.

---

## Departures from Google Cloud, product by product

### Cloud KMS

- **Key material is derived, not generated, and lives in process memory.** Real
  Cloud KMS does not let you export key material at all. The model needs a
  byte string to encrypt with, so `deriveMaterial` hashes the key name and
  version. Anything derived this way is predictable; the module is not a
  cryptographic artifact.
- **Encryption is deterministic.** `envelopeEncrypt` takes a nonce and derives
  the initialisation vector from it, so `make report` produces byte-identical
  output on re-run. Deterministic AES-GCM with a reused IV is a serious flaw in
  anything real. It is acceptable here only because every plaintext is
  synthetic and the ciphertext is never a security boundary.
- **DEK wrapping is an exclusive-or, not an encryption.** It models the
  *shape* of envelope encryption — a data key wrapped by a key you cannot
  export — and nothing about its strength.
- **There are no key rings, locations, protection levels, import jobs,
  external key managers or IAM conditions.** A key is a name and a list of
  versions.
- **Destroying a version is immediate.** Real Cloud KMS schedules destruction
  after a waiting period during which the version can be restored.
- **Separation of duties is computed from a grant list.** There is no policy
  hierarchy, no inherited binding and no deny policy, so a violation that a
  real organization would inherit from a folder is invisible here.

### Secret Manager

- Versions, pinning, disable, enable and destroy are modelled. Replication
  policy, rotation schedules, expiry, annotations, regional secrets, CMEK and
  IAM are not.
- `disable` and `destroy` take effect immediately. There is no waiting period
  and no delayed destruction.

### IAM, Workload Identity Federation and Privileged Access Manager

- **There is no policy hierarchy.** Grants are a flat list on one resource.
  Inheritance from folders and the organization — which Article 9 models — is
  absent here, so this module cannot show a grant arriving from above.
- **A credential is a record with a subject, an audience and an expiry.**
  There is no token exchange, no attribute mapping, no provider configuration,
  no signature and nothing to steal.
- **An entitlement grant is revoked by the clock.** The model checks an expiry
  at authorization time. Privileged Access Manager removes the role binding,
  which is a different mechanism with different failure modes — notably that
  something has to run for the removal to happen.
- **Approval is a string.** There is no approver workflow, no notification and
  no second human.

### VPC Service Controls

- **Egress is a flat allow-list of `(component, destination)` pairs.** Real
  ingress and egress rules match on identity type, service, method, source
  network, device and more, and the definitions "refer to the direction of the
  request and not to the direction of data movement". The model has no concept
  of a request direction that disagrees with the data direction.
- **Dry-run mode is a boolean.** Real dry-run perimeters produce logs that are
  the entire point of the mode; the model returns a flag.
- There are no access levels, no perimeter bridges, no ingress rules and no
  Google-managed resources that are reachable regardless of policy.

### Cloud Logging and Cloud Trace

- **`SinkFilteredEmitter` models a sink exclusion filter, and the model keeps
  what the API received.** This is the one place where the model is *more*
  informative than the platform: a real exclusion filter drops the entry and
  you cannot then read what was dropped. The model keeps it so a test can
  assert the escape happened.
- There are no log buckets, no retention, no `_Required` sink, no aggregated
  sinks and no intercepting sinks. Audit-log immutability is asserted in the
  article from documentation, not modelled here.
- A trace is a flat set of attributes. There are no spans, parents, sampling
  decisions or trace context propagation.

### Sensitive Data Protection

- **Not modelled at all, and deliberately so.** Sensitive Data Protection
  assigns each finding a likelihood, because a production scanner does not know
  what the sensitive value was. The escape scan in this module knows exactly
  what the harness put in, so it returns a verdict. The two are not
  substitutes and the module does not pretend to implement the former.

### Binary Authorization, Artifact Registry and Cloud Build

- **An attestation is a pair of strings.** There are no signatures, no
  attestors, no public keys, no notes and no occurrences, so nothing here
  demonstrates that provenance cannot be forged.
- Continuous validation, breakglass, and per-cluster policies are absent.

### Cloud Armor, Apigee, API Gateway, Cloud Run, GKE

- **Not modelled.** Ingress is a property of the boundary graph: a component
  either can or cannot open a connection to another. Web application firewall
  rules, API proxies, authentication at the edge and platform ingress settings
  are discussed in the article and have no code here.

---

## Departures in the boundary model itself

- **Scope classification is this module's reading of Google Cloud's published
  scoping guidance, expressed as code.** It is not the guidance, it is not the
  standard, and a Qualified Security Assessor's determination is a human
  judgement that no function reproduces. The classification exists so that a
  design change produces a different number, not so that the number is an
  assessment.
- **The graph is complete by assumption.** A component that can reach the
  boundary through a path nobody wrote down is classified as out of scope. This
  is the model's largest weakness and it is the same weakness the real exercise
  has.
- **There is no time.** Components do not come and go, connections are not
  added by a change nobody reviewed, and grants do not accumulate. The one
  place time exists is the access plane's expiry check.
- **One account number, one payment, one run.** There is no concurrency, no
  retry, no partial failure and no volume. Article 12's module covers repeated
  effects; this one assumes each step happens once.
- **The escape scan looks for values it was told about.** In production nobody
  can hand the scanner the secret, which is exactly why production uses a
  likelihood-based detector instead. The scan belongs in an integration test
  suite and nowhere else.
- **Eight encodings is a list, not a closure.** Compression, encryption,
  chunking across two fields, a value split by a line break, and any encoding
  invented after this was written all defeat it.
