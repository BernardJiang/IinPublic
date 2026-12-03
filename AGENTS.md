# AGENTS.md — IinPublic Development

## Project

IinPublic is a decentralized, peer-to-peer application for discovering and exchanging structured conversations ("talks").

Core design principles:
- Talk data is stored in Gun.js and synchronized through direct peer-to-peer connections.
- Relay servers are primarily for peer discovery and connection establishment, not routine talk exchange.
- Preserve decentralized identity, data integrity, and cross-device compatibility.
- Do not introduce centralized storage or relay-based talk synchronization without explicit approval.

## Working Rules

- Inspect relevant source files and documentation before making changes.
- Prefer small, targeted changes over large rewrites.
- Preserve existing behavior unless a change is explicitly requested.
- Follow existing TypeScript, JavaScript, and project conventions.
- Do not introduce new dependencies without explaining why.
- Keep changes compatible with supported web, desktop, and Android platforms.
- Document significant architectural decisions.

## Testing

- Run relevant existing tests after modifying code.
- Check type errors, lint errors, and affected unit tests.
- Run relevant Playwright E2E tests for UI changes.
- Do not claim tests passed unless they were actually executed.
- Report failures, skipped tests, and unverified behavior.

## Safety

- Never disclose credentials, API keys, private identity keys, or personal data.
- Ask before destructive operations, publishing, deployment, or pushing changes to remote repositories.
- Do not modify production infrastructure without approval.
- Prefer reversible changes and preserve backups when appropriate.

## Context and Memory

- Use Hermes's built-in context and memory capabilities.
- Read project documentation only when relevant to the current task.
- Do not automatically load historical session logs or unrelated memory files.
- Keep long-term project knowledge in appropriate documentation.
- Avoid repeatedly reading large files when a focused search is sufficient.

## Task Execution

1. Understand the requested change.
2. Inspect the relevant implementation and documentation.
3. Explain the approach for significant changes.
4. Implement the smallest appropriate solution.
5. Run relevant verification.
6. Summarize changes, test results, and remaining issues.

## Project Documentation

Consult relevant files under `docs/` for detailed architecture, identity, networking, testing, and deployment information. Verify their current names and contents before relying on them.

