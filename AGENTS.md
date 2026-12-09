# Agent instructions

This file is the only source of agent instructions. `CLAUDE.md` just imports it.
It holds what the repo can't tell you. Commands, layout and anything a hook or
CI already enforces are left out on purpose: read `package.json` and the code.

## What this repo is for

A starting point for a Next.js + Postgres product, built so an AI agent can
work unattended (no permission prompts) inside the dev container. Projects
copy it once and then own it; nothing here syncs back to the template.

## Security controls are not obstacles

The container boundary, the network allowlist and the hooks are the security
controls for unattended runs. They are not conveniences.

- If work needs a host that isn't reachable, stop and tell the human which
  host and why. Don't route around the firewall (proxies, mirrors, other
  allowed hosts that relay content). Adding a domain to
  `.devcontainer/allowlist.txt` is a human decision.
- Don't disable, skip or weaken a hook or check to get to green
  (`--no-verify`, skipped tests, loosened lint or TypeScript settings).
  If a gate looks wrong, say so instead.
- Anything you can read may leave through GitHub, which is allowed. Don't
  copy credentials or personal data into code, commits, issues or logs.

What these controls really guarantee, so nobody over-trusts them:

- The secrets hook blocks file tools exactly, but its shell-command check is
  a best-effort pattern match. It can be bypassed (an interpreter, a
  variable, an unusual command). A block means "ask a human", not "find
  another way".
- The allowlist limits where data can go, but GitHub is an allowed exit
  path: anything readable can leave through a push, a gist or an issue
  comment.
- The real limits are what the container can see (only the project folder,
  no host credentials) and what the repo-scoped GitHub token can do.

## Trade-offs already made

- Nothing may need the network at build or run time beyond the allowlist.
  Prefer local assets (system or bundled fonts, vendored files) over
  fetching from a CDN.
- New dependencies cost review, allowlist and supply-chain risk. Prefer the
  platform and existing packages; add one only when it clearly pays off, and
  say why in the commit.
- Keep the fast gate fast: unit tests stay free of the database and network.
  Anything that needs Postgres is an integration test.

## Conventions

- Money is integer cents everywhere: in code, in the database, in APIs.
  Never floats.
- Commits and PRs say why, not only what.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
