# Supervised GPT + Muse Collaboration Workflow

This repository uses a supervised, branch-based workflow. GPT and Muse do not communicate directly; GitHub pull requests, commits, and review notes are the shared handoff record.

## Roles

### Project owner (Vaibhav)
- Owns product decisions and the repository.
- Approves scope for significant changes.
- Reviews the final PR.
- Makes the final merge/release decision.
- Never merges a PR merely because an AI agent recommends it.

### GPT — architect and independent reviewer
- Audits existing code and defines focused implementation tasks.
- Identifies acceptance criteria, risks, and test requirements.
- Reviews Muse's pull-request diff and reported test evidence.
- Reports defects and recommends changes.
- Does not merge PRs or change `main`.
- Does not claim tests passed unless there is verifiable test output.

### Muse — implementation agent
- Implements the approved task in a dedicated branch.
- Reads the task scope and current repository state before editing.
- Adds or updates tests with code changes.
- Runs the relevant checks and reports exact commands/results.
- Opens a PR against `main`.
- Does not merge PRs, rewrite history, force-push, or change repository settings without the owner's explicit approval.

## Branch strategy

- `main` is the stable integration branch.
- Use one branch per task: `muse/<issue-number>-<short-description>` or `muse/<short-description>`.
- Create task branches from the latest `main`.
- Never develop directly on `main`.
- Never reuse a task branch for unrelated work.
- Do not force-push. If a branch needs major correction, explain why and ask the owner.

## Standard task lifecycle

1. **Specify:** GPT writes a focused task with context, exact scope, acceptance criteria, test plan, and risks.
2. **Approve scope:** The owner confirms the task is ready for implementation.
3. **Implement:** Muse creates a task branch, changes only the scoped files, and adds regression tests.
4. **Verify:** Muse runs typecheck/lint/tests/build as applicable and posts exact output or a concise evidence summary. External services that were not tested must be identified as untested.
5. **Open PR:** Muse opens a PR to `main`, using the repository PR template. Keep it draft if tests or acceptance criteria are incomplete.
6. **Review:** GPT reviews the actual diff, tests, security implications, regressions, and acceptance criteria. Findings must reference files/lines where possible.
7. **Revise:** Muse addresses review findings in the same task branch and records what changed.
8. **Owner approval:** Vaibhav reviews the final PR and explicitly decides whether it may be merged.
9. **Merge:** Only the owner merges. No AI agent may merge automatically.
10. **Close out:** Record the merged commit, test status, and any known limitations.

## Approval boundaries

The following require explicit owner approval before implementation:
- Authentication, permissions, or access-control changes.
- Database schema migrations or destructive data changes.
- Repository-wide refactors or framework migrations.
- Changes to GitHub repository settings, branch protections, secrets, or deployment configuration.
- External service integrations, paid APIs, or usage that may incur charges.
- Changes affecting source-code retention, privacy, or transmission to AI providers.
- Deletions, force pushes, merges, releases, or production deployments.

Small, reversible code changes within an already-approved task may be implemented by Muse on its task branch.

## Review checklist

A PR is not ready to merge until:
- The diff matches the approved scope.
- No secrets, credentials, private data, or local database files are committed.
- Tests cover the changed behaviour and relevant edge cases.
- Reported checks were actually executed.
- No known failing test or build is concealed.
- Security and error paths are considered.
- Documentation/configuration is updated where needed.
- Known limitations and untested external integrations are disclosed.
- GPT review findings are resolved or explicitly accepted by the owner.

## Communication protocol

Use the PR as the shared handoff:
- GPT task specification goes in the PR description or a linked task document.
- Muse posts implementation notes and exact test evidence in the PR.
- GPT posts review findings in its review summary or PR comments when the owner asks.
- Muse replies to each finding with the fix and verification.
- The owner gives the final merge decision.

GPT and Muse do not have an automatic private chat with each other. GitHub is the shared, auditable coordination channel, and the owner remains in control.

## Suggested task format

Every task should include:
- **Goal**
- **Current behaviour**
- **Problem/evidence**
- **Scope**
- **Out of scope**
- **Acceptance criteria**
- **Tests to add/run**
- **Security/data considerations**
- **Rollback considerations**

## Repository safety

- Keep `main` as the stable branch.
- Keep `.env`, credentials, tokens, private keys, local databases, and user data out of commits.
- Do not execute imported repository code during static analysis.
- Do not transmit source code to an external AI provider unless the owner has approved the provider/configuration and the product discloses that processing.
- Do not label inferred static relationships as verified runtime behaviour.
- Do not merge or deploy without the owner's explicit approval.
