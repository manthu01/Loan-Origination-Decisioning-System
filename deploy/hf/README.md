---
title: CreditFlow
emoji: 🏦
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 7860
pinned: false
short_description: Loan decisioning with maker-checker approvals and audit replay
---

# CreditFlow: public demo

A loan origination and credit decisioning platform: versioned policy rules, a WOE/IV
scorecard with an XGBoost shadow challenger, a hash-chained audit log with deterministic
replay, and a credit-ops console with two-person (maker-checker) approvals.

Sign in with the role switcher on the login page: propose an override as an analyst,
switch to the credit manager, approve it, and see the audit entry. Data resets nightly
and whenever the Space restarts.

Source: https://github.com/manthu01/Loan-Origination-Decisioning-System

This Space holds only a `Dockerfile` that clones the source at a fixed commit and runs
the whole stack (Postgres, Redis, the scoring service, the orchestrator and the console)
in one container. See `deploy/hf/` in the source repo.
