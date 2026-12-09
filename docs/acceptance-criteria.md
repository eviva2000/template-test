# Acceptance criteria: Next.js + Postgres harness template

Status: agreed scope, v1, revision 4. All decisions confirmed. No implementation yet.

Each criterion has an ID so commits, PRs and tests can point to it. A criterion passes only when the check described in it can be run and gets the stated result.

## 0. Scope

**In scope:** a GitHub template repository with a one-time init step, the Next.js app skeleton, Postgres, a dev container with a network allowlist, Claude Code installed inside it, AGENTS.md, a test-gate hook, a secrets hook and a GitHub Actions gate.

**Out of scope for v1:** auth, deployment, a UI kit, observability, a production Dockerfile, end-to-end (Playwright) tests, keeping derived projects in sync with later template changes, and GitHub Codespaces support.

**Main use case:** an AI agent runs unattended inside the dev container (for example, without permission prompts). The container boundary, the network allowlist and the secrets hook are security controls for that case. They are not conveniences.

---

## 1. Creating a project from the template

- **AC-1.1** The repository is marked as a GitHub template repository. "Use this template" produces a new repo with no history from the template.
- **AC-1.2** A single documented init command, run once in the new repo:
  - replaces every project-name placeholder (package name, README title, compose project name, database names)
  - removes template-only files (this document and the template self-test workflow, see section 9)
  - prints the `gh` command that sets up branch protection for `main`, or applies it with explicit confirmation. Branch protection means a pull request is required and the CI jobs from AC-8.1 are required status checks.
- **AC-1.3** After init, a search of the repo for the placeholder token returns no matches.
- **AC-1.4** Running init a second time does nothing and says it has already run.
- **AC-1.5** Derived projects copy the template once. Nothing in a derived project refers back to the template repo or expects to sync with it.
- **AC-1.6** If the repo is private and the account's GitHub plan doesn't allow branch protection or rulesets on private repos, init says so plainly. It doesn't report the branch protection as applied when it isn't.

## 2. App, toolchain and example code

- **AC-2.1** Next.js uses the App Router, with TypeScript `strict: true`.
- **AC-2.2** pnpm is the only package manager. The lockfile is committed, and running `npm install` or `yarn` is refused through `packageManager` / `only-allow` or an equivalent.
- **AC-2.3** The Node version is pinned in `.nvmrc` and matched by `engines.node` in `package.json`. The dev container and CI both use that same version.
- **AC-2.4** Next.js telemetry is turned off by default (`NEXT_TELEMETRY_DISABLED=1`), so it needs no allowlist entry.
- **AC-2.5** `pnpm dev` starts the app inside the dev container and it is reachable from the host browser.
- **AC-2.6** `next build` passes inside the dev container with the firewall on. The app fetches nothing from non-allowlisted hosts at build time. For example, it uses local or system fonts, not Google Fonts fetched at build time.
- **AC-2.7** The template ships one small domain function, for example an order total calculated in integer cents.
- **AC-2.8** That function has unit tests covering at least an empty order, multiple line items and quantity greater than one. The tests run as part of `pnpm verify`.

## 3. Database

- **AC-3.1** Postgres runs as a docker compose service next to the app, pinned to one major version (17).
- **AC-3.2** The dev database and the test database are separate. Running the tests never writes to the dev database.
- **AC-3.3** Drizzle is the database layer. Migrations are committed in the repo and applied by a single documented command.
- **AC-3.4** One example table exists, together with its migration.
- **AC-3.5** `GET /api/health` returns 200 and confirms it queried the database. When the database is down it returns a non-200 status.
- **AC-3.6** Running all migrations against an empty database succeeds, and running them again does nothing.
- **AC-3.7** At least one integration test writes a row to the example table in the test database and reads it back. It runs through the integration script from AC-6.7.

## 4. Dev container, network allowlist and Claude Code

- **AC-4.1** Opening the repo in VS Code with Dev Containers on macOS with Colima builds and starts the container without manual steps. Reference host: Intel Mac, macOS 13, 8 GB RAM, Colima (vz, virtiofs) with 2 CPUs and 2 GiB. The container must not depend on Docker Desktop-only features: no BuildKit-only Dockerfile syntax, and no `host.docker.internal`.
- **AC-4.2** When the container starts, a firewall blocks all outbound traffic by default, over **both IPv4 and IPv6** (iptables/ip6tables and ipset, `NET_ADMIN`). The firewall is applied before any user or agent process runs.
- **AC-4.3** The allowed domains are listed in **one** file that a derived project can edit. By default it allows:
  - the npm registry
  - GitHub (git, API and release downloads)
  - the Anthropic API
  - the hosts Claude Code needs to sign in and run.
- **AC-4.4** Inside the container, a request to an allowed domain (for example `registry.npmjs.org`) succeeds.
- **AC-4.5** Inside the container, a request to a domain that isn't allowed (for example `example.com`) fails within 10 seconds, over IPv4 and over IPv6.
- **AC-4.6** The app can reach the Postgres service and the host browser can reach the app's dev server, even though outbound traffic is blocked.
- **AC-4.7** If the firewall fails to apply, the container refuses to start or exits. It never runs with the network open.
- **AC-4.8** After adding a domain to the allowlist file and rebuilding the container, that domain becomes reachable. No other change is needed.
- **AC-4.9** The agent's user inside the container is not root and has **no general sudo**. If it needs sudo at all, it is limited to running the firewall script at container start. That user cannot change the firewall rules.
- **AC-4.10** Only the project folder is mounted from the host. The container gets no host home directory, no `~/.ssh`, and no Docker socket.
- **AC-4.11** No host credentials reach the container:
  - Inside the container, `ssh-add -l` reports that no agent is available.
  - Git has no credential helper forwarded from the host.
  - `env` contains no host tokens.
  - This holds even though VS Code Dev Containers forwards the SSH agent and git credentials by default, so the template must turn those defaults off.
- **AC-4.12** Any GitHub token used inside the container is a fine-grained token limited to this one repository, with the least permissions the workflow needs.
- **AC-4.13** Claude Code is installed in the container at a pinned version. It runs from a plain terminal inside the container (`docker exec` or `devcontainer exec`) without VS Code, signs in, and completes one prompt with the firewall on.

## 5. AGENTS.md

- **AC-5.1** `AGENTS.md` at the repo root is the single source of agent instructions. `CLAUDE.md` contains only an `@AGENTS.md` import (plus Claude-specific lines if needed).
- **AC-5.2** AGENTS.md holds only what the agent cannot discover from the repo itself, such as intent, trade-offs and non-obvious conventions. It does not repeat commands, folder layout or rules already enforced by hooks. A line stays only if both are true: the agent cannot find it out by itself, and it holds everywhere in the repo. Anything true only for one folder or file belongs next to that code, not in AGENTS.md.
- **AC-5.3** AGENTS.md is about 100 lines or fewer.
- **AC-5.4** Every command or path named in AGENTS.md exists in a fresh project.

## 6. Test gate

- **AC-6.1** A single `pnpm verify` script runs lint, typecheck and unit tests. The `Stop` hook and CI both call this script, so they can't drift apart.
- **AC-6.2** A Claude Code `Stop` hook is configured in `.claude/settings.json`, committed in the repo, and runs `pnpm verify`. It skips without running anything when no files in the working tree changed since the last verify run, so a plain answer costs no verify time.
- **AC-6.3** If `pnpm verify` fails, the hook blocks the agent from stopping and passes the failure output back to the agent.
- **AC-6.4** If `pnpm verify` passes, the agent stops normally.
- **AC-6.5** On a fresh project, `pnpm verify` finishes in under 90 seconds inside the dev container.
- **AC-6.6** The hook can't trap the agent in an endless loop:
  - A counter allows **three** consecutive red rounds.
  - On the fourth stop attempt, the hook lets the agent stop and states clearly in its output that verify is still failing.
  - The counter resets when verify passes and at the start of each new user prompt.
- **AC-6.7** DB integration tests are not part of `pnpm verify`. They run through a separate script that works both locally against the test database and in CI.
- **AC-6.8** A git pre-commit hook runs lint on the staged files and a project-wide typecheck. It installs automatically when dependencies are installed and finishes in under 20 seconds on a fresh project.

## 7. Secrets protection

- **AC-7.1** A Claude Code `PreToolUse` hook is committed in `.claude/settings.json`.
- **AC-7.2** The hook stops the agent from reading, editing or writing:
  - **Secret files:** `.env`, `.env.*` (except `.env.example`), `*.pem`, `*.key`, `id_rsa*`, `id_ed25519*`, and the Claude Code credentials file in the container user's home.
  - **Gate files:** `.claude/settings.json` (and `.claude/settings.local.json`), the hook scripts, the firewall script and the allowlist file.
  - Any path in a list in the hook's config that a derived project can extend.
- **AC-7.3** The hook blocks shell commands that obviously expose or change protected paths: `cat`, `less`, `head`, `tail`, `grep`, `sed`, `cp`, `mv`, `rm` and output redirection used on them, and bare `env` and `printenv`.
- **AC-7.4** When the hook blocks something, the agent sees a clear reason and the action does not run.
- **AC-7.5** The hook doesn't block normal work. It allows reading `.env.example`, running `pnpm verify`, and reading or editing source files.
- **AC-7.6** AGENTS.md and the README describe the limits honestly:
  - Shell-command blocking is a best-effort pattern match and can be bypassed.
  - The allowlist limits where data can go, but **GitHub is an allowed exit path**. Anything the agent can read could leave through a push, a gist or an issue comment.
  - The real limits are what the container can see (AC-4.10, AC-4.11) and what the repo-scoped token can do (AC-4.12).
- **AC-7.7** A committed `.env.example` lists every required variable with placeholder values, and `.gitignore` excludes every other `.env*` file.
- **AC-7.8** There is no local gitleaks pre-commit hook. Scanning commits for secrets happens in CI (AC-8.2).

## 8. GitHub Actions gate

- **AC-8.1** On every PR and every push to `main`, CI runs these jobs, each separately named:
  - `pnpm verify`
  - integration tests against a Postgres service container at the same pinned version
  - `next build`
  - `pnpm test:hooks`
  - the gitleaks scan.

  Every job installs dependencies as its own step, because jobs don't share files.
- **AC-8.2** If a commit in the PR adds a string that looks like a real secret, the gitleaks job fails.
- **AC-8.3** If any job fails, the overall check is red. Once init's branch protection is applied (AC-1.2), `main` accepts changes only through a pull request whose required checks are green.
- **AC-8.4** CI uses the Node version from `.nvmrc` and installs with the frozen lockfile.
- **AC-8.5** CI needs no repository secrets or license keys to pass on a fresh project. Gitleaks runs as the binary, pinned to **v8.30.1** (the latest release as of 2026-12-04) and checked against the release's published checksum, instead of the gitleaks GitHub Action, because that action needs a license key for organization accounts. The version is set in exactly one place in the workflow and changes only through a deliberate PR.

## 9. Hook tests and template self-test

**Kept in every derived project:**

- **AC-9.1** `pnpm test:hooks` runs the hook scripts directly with sample inputs and checks their results:
  - The secrets hook blocks a read of `.env`, a `printenv`, and an edit of `.claude/settings.json`.
  - The secrets hook allows a read of `.env.example`.
  - The `Stop` hook blocks while a unit test is deliberately failing, and lets the agent stop after the third red round (AC-6.6).
  - Paths a derived project adds to the protected list are covered automatically.

**Template repo only, removed by init:**

- **AC-9.2** A freshly initialised copy passes every job from AC-8.1.
- **AC-9.3** A commit containing a fake secret fails the gitleaks job.
- **AC-9.4** Inside the dev container (built in CI), a non-allowlisted domain can't be reached over IPv4 or IPv6, and an allowlisted one can.
- **AC-9.5** Inside the dev container, the checks in AC-4.10 and AC-4.11 pass.

---

## Decisions

**Confirmed:** Postgres 17. Telemetry is turned off instead of having an allowlist entry. The pre-commit typecheck covers the whole project. Init removes template-only files, but the hook tests stay in every project as `pnpm test:hooks`. The `Stop` hook allows three red rounds.

**Also confirmed (added in revision 2):**

1. The **allowlist file** is protected (AC-7.2), along with the other gate files.
2. `mv`, `rm` and output redirection are blocked on protected paths (AC-7.3).
3. The `Stop` hook's **counter resets** on a green verify and at the start of each new user prompt (AC-6.6).
4. `pnpm test:hooks` **runs in CI** as its own job (AC-8.1).
5. Gitleaks runs as the **pinned binary instead of the GitHub Action** (AC-8.5).

**Changed in revision 4:** AC-4.1 targets Colima instead of Docker Desktop, to match the reference development host.
