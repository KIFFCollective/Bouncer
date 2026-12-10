# Roadmap: usage and billing

Accepted by the operator 2026-12-09. Not part of v1. U1 is built, not deployed.
Contract: `docs/SPEC.md` section 18 and decisions D29 to D39. Research:
`docs/research/quotas-and-billing.md`.

No payment provider is selected. The plan is provider agnostic: the manual adapter
comes first, and the real provider is chosen later (U3).

## U0: Plan

- [x] Research report (`docs/research/quotas-and-billing.md`)
- [x] Operator accepts the design and the limit kinds (2026-12-09)
- [x] SPEC section 18 and D29 to D39 written
- [x] VERIFY whether Void supports app-defined Durable Objects (only for D39's upgrade
      path). It does (DECISIONS)

## U1: Billing server with the manual adapter

Value: real quotas and credits for every internal app, with no money involved.
Effort: about 1.5 to 2 weeks. Running cost: about nothing beyond Workers Paid; D1 stays
inside the included amounts at small scale.

- [x] `core`: usage types, `quota_exceeded` and `insufficient_credits` codes,
      `billing:read`, `billing:manage` and the `usage:write` machine scope (D3, D36)
- [x] `apps/billing-server` template (name open, D31): plans, allowances, balances,
      reservations, ledger with a unique idempotency index, outbox, webhook inbox, the
      expired reservation sweep cron
- [x] Provider adapter interface plus the `manual` adapter: the operator assigns plans
      on an operator page, with audit entries
- [x] `@kiffcollective/bouncer-kit/usage` entry point, no new dependency (D38)
- [x] Unit tests (conditional reserve, idempotent repeats, commit above reservation,
      sweep) and a smoke script with a mock app using a machine token

Done when: a mock app reserves, commits and is refused at its cap, and a repeated call
with the same key changes nothing.

## U2: First app on it (Paparazzi)

Value: guards the most expensive resource (containers). Effort: about 1 week, in the
Paparazzi repo. Needs Paparazzi on the kit, or at least on machine tokens.

- [ ] Credits for `paparazzi.sandbox_seconds`, reserved at submit, committed by the
      consumer
- [ ] Concurrency cap and retention per plan

Done when: a job is refused with 402 when credits run out, and a redelivered queue
message does not charge twice.

## U3: First real provider adapter (provider not chosen)

Blocked on an operator decision: which provider, and whether it must be a merchant of
record. Candidates are compared in the research report. The tax and legal open items in
SPEC 18 are handled before it takes real money.

- [ ] Operator chooses the provider
- [ ] Adapter: customers per organization, checkout and portal links, signed webhooks
      into the inbox, daily reconcile, usage export with the ledger's keys, credit packs
- [ ] Built and tested against the provider's sandbox; real sign-up by the operator

Effort: about 1 to 1.5 weeks once chosen. Cost: the provider's fees.

## U4: Hoard storage quotas

Needs Hoard on the kit and a namespace to organization mapping (Hoard's own plan).

- [ ] Gauges `hoard.lfs_bytes` and `hoard.repos`, reserved in the LFS batch handler
- [ ] Nightly R2 count corrects the gauge

## Later

- A second provider adapter, to prove the interface is neutral.
- Postarella only if Postarella itself decides to offer a hosted copy.
