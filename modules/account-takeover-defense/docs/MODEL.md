# What this model is, and every way it departs from real Google Cloud

This module is a deterministic simulation of one synthetic bank's login traffic
for 28 days. It contains no Google Cloud client, calls no API, and creates no
resource. Every number it prints is a **Simulated result** of choices I made.
This file lists those choices, starting with the ones most likely to mislead.

## The scores are mine, not Google's

- **Account-takeover risk** (`atoRisk`) is a draw from distributions I wrote in
  `src/world.ts`: low for a real customer on a known device, middling for a real
  customer on a new device, high for bots, and spread widely for human-paced
  stuffing and phishing so that attackers and customers overlap. Account defense
  in Google Cloud Fraud Defense builds a site-specific model from your traffic and
  your annotations; its documentation gives a table of thresholds and *maximum*
  false positive rates (0.5 → 4%, 0.7 → 1%, 0.9 → 0.25%). Nothing here reproduces
  that table, and the module's step-up rates cannot be compared with it.
- **The real score learns.** The documentation says scores in staging and in the
  first seven days can differ from long-term production scores, and that
  annotations tune the site model. This model counts annotations (claim K11) but
  they change nothing. There is no warm-up and no drift.
- **Bot scores** use only 0.1, 0.3, 0.7 and 0.9, the four levels the
  documentation says are available before a billing account is added.
- **Password defense** is a boolean on the login event. The real feature checks a
  hash prefix with secure multi-party computation and Google recommends a 500 ms
  timeout for assessments that use it. No latency is modelled.
- **SMS defense** risk is a fixed number per phone number. The real verdict is per
  assessment.
- **Directions are modelled as documented**: bot score 1.0 = likely human;
  account-takeover risk 1.0 = high risk; SMS defense risk 1.0 = high confidence of
  toll fraud. The `inverted-scores` mutation shows what one misreading costs.

## There is no Identity Platform in the model

The design in the article uses Identity Platform for sign-in, but the module
models only the policy decisions. In particular:

- Identity Platform's own MFA challenges every enrolled user. It is not
  risk-based, so the article's design leaves it off: the login service owns the
  second factors (passkey, TOTP, SMS and email codes) and signs the customer in
  with a custom token. The module's step-up decision is that service's decision.
- Identity Platform blocking functions (`beforeSignIn`) run *after* a second factor
  has been verified, and must answer within seven seconds. The module does not
  model where the decision runs or how long it takes.
- **Passkeys are not an Identity Platform feature.** The model treats a passkey as
  a standard WebAuthn credential the application verifies itself.

## Factors and people

- **Completion rates are invented**: passkey 0.99, TOTP 0.97, SMS 0.95, email 0.93
  (`COMPLETION` in `src/simulate.ts`). They decide how many real customers fail a
  prompt. Real rates depend on the product, the population and the country.
- **A phishing page can relay any typed code for 30 minutes** (SMS, TOTP, email)
  and cannot use a passkey. This follows the definition of phishing resistance in
  NIST SP 800-63B-4; real passkey deployments have their own gaps (synced-key
  account recovery, fallback to weaker factors) that are not modelled.
- **A6 (remote access) always gets the customer's approval.** That is the attack.
- **The owner cancels a held recovery only by signing in on their home device
  during the hold.** No email reading, no SMS (their number has been ported), no
  call to the bank. This is pessimistic in one direction (real owners may notice
  sooner) and optimistic in another (real owners may ignore the banner). The
  A4 results depend heavily on it, and on how often my synthetic customers sign in.
- **The attacker in an assisted recovery always fails the identity check.** Real
  assisted recovery (a call centre, a branch, a document upload) is itself a target
  for social engineering. The module gives it a free pass.
- **A ported number stays ported** until the end of the month.
- **New-device notifications are sent in the design but nobody reacts to them.**
- **Attackers follow scripts**: log in, try a change, come back 25 hours later and
  try again. Nobody adapts to the policy, waits for night, or retries elsewhere.

## Sessions, devices and limits

- Sessions last 12 hours. A device is trusted 24 hours after its first successful
  login. A *limited* session (new device, verified by anything but a passkey)
  cannot change phone, email or factors for 24 hours. Payee changes follow the same
  rule. Limited sessions can still read the account: **contained is not harmless.**
- Payments are not modelled at all. A6's payee is the only money-adjacent event.

## SMS and money

- Prices: GB $0.04 per SMS, the rate on the Identity Platform pricing page
  (checked 2026-12-01). `XX` is a synthetic destination priced at $0.44, that
  page's *All other regions* rate. No real country is named as a fraud source.
- The SMS gate allows GB and IE, refuses SMS defense risk ≥ 0.8, and caps each
  number at three a day. These are my numbers, not recommendations.

## What is not modelled

- An outage of the risk service. Whether to fail open or closed when
  `CreateAssessment` does not answer is a real decision this model never faces.
- Latency of any call.
- More than one bank, more than one month, more than one seed. There are no
  confidence intervals. A3 has 40 attacks and A4 has 15; percentages of those are
  not stable estimates of anything.
- Fraud after login (payment scoring). That belongs to other articles in the series.

## How the results are checked

`src/oracle.ts` recomputes every attack outcome from the accounts' recorded
history and the session table, and recounts prompts, logins and SMS from logs
written at different points from the ones `src/metrics.ts` reads. It shares the
price table with `metrics.ts` (data, not arithmetic). It agrees on every run in
`results/report.md`, and `tests/oracle.test.ts` shows it disagreeing when the
attack ledger or the decision log is corrupted.
