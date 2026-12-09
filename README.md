# harness-template

A starting template for a Next.js (App Router, TypeScript strict) + Postgres 17 +
Drizzle product, set up so an AI coding agent can work unattended inside the dev
container. A network allowlist, a Claude Code `Stop` hook that runs
`pnpm verify`, and a git pre-commit hook act as the guardrails (see
[Gates](#gates)). Copy it once to start a new project and then own the copy;
nothing syncs back to the template.

<!-- template-only:start -->
## Starting a new project from this template

1. On GitHub, **Use this template** → **Create a new repository**. The new
   repo starts with one commit and none of this repo's history.
2. Clone it and run init **once**, from the repo root, on a clean working tree:

   ```sh
   pnpm init:project my-shop       # or: node scripts/init-project.mjs my-shop
   ```

   Init needs no `pnpm install` and no network. It:
   - replaces the placeholder name everywhere: package name, README title,
     compose project, dev container name, and the database names
     (`my_shop_dev`, `my_shop_test`)
   - removes the template-only files: this section, `docs/acceptance-criteria.md`,
     the template self-test workflow and `.github/template.json`
   - prints the `gh` command that protects `main` (pull request required, all
     CI jobs required). If `gh` is signed in, it offers to apply it and asks
     first. If the repo is private and your plan doesn't allow branch
     protection there, it says so and reports it as **not** applied.
3. Review `git diff` and commit.

Running init again does nothing and says it has already run.

**Template self-test.** `.github/workflows/template-self-test.yml` runs only in
this template repo; init removes it. On every PR and push to `main` it makes
a fresh copy, initialises it, and checks that the copy passes every CI job,
that gitleaks catches a commit with a fake secret, and that inside the dev
container (built on the runner) the firewall and host isolation checks in
`.devcontainer/check.sh` pass. GitHub's Linux runners have no IPv6 route, so
the IPv6 check there shows that IPv6 traffic fails, not that the ip6tables
rules work against a live IPv6 network. Use a Colima host for that.

<!-- template-only:end -->
## Requirements

- Node: the version in `.nvmrc` (also enforced by `engines.node`).
- pnpm: the version in `packageManager`. npm and yarn are refused.
- A Docker engine with Docker Compose, for the Postgres service. On macOS we
  use [Colima](https://github.com/abiosoft/colima) (`brew install colima docker docker-compose`).
  Docker Desktop also works; skip the `colima` steps if you use it.

## Getting started

Start the Docker engine first. With Colima, the default VM (2 CPUs, 2 GiB) is
enough:

```sh
colima start                   # once per boot; `colima status` shows if it's running
docker info >/dev/null && echo "docker is up"
```

Then, from the repo root:

```sh
cp .env.example .env
docker compose up -d db        # Postgres 17 with harness_template_dev and harness_template_test databases
pnpm install
pnpm db:migrate                # apply all migrations to DATABASE_URL
pnpm dev
```

`GET /api/health` returns 200 after running a query against the database, and 503 when it can't.

## Dev container

The dev container is where an agent can run unattended. Its network is
default-deny: only the hosts in `.devcontainer/allowlist.txt` are reachable.

**Open it:** in VS Code with the Dev Containers extension, run
"Dev Containers: Reopen in Container". It builds, waits for the firewall,
and runs `pnpm install`. Any Docker engine works; tested on Colima.

**Without VS Code** (from the repo root):

```sh
colima start                            # if the Docker engine isn't running yet
export COMPOSE_FILE=docker-compose.yml:.devcontainer/compose.yml
docker compose up -d --build --wait     # firewall first, then app and db
docker compose exec app pnpm install --frozen-lockfile
docker compose exec app claude          # Claude Code, as user `node`
docker compose exec app bash .devcontainer/check.sh   # section 4 self-check
docker compose down                     # stop (volumes are kept)
colima stop                             # optional: shut down the VM
```

If the build or `next build` runs out of memory, give Colima more:
`colima stop && colima start --memory 4`.

Inside the container, `DATABASE_URL` points at the `db` service; this
overrides `.env`. `pnpm dev` is reachable from the host at
http://localhost:3000.

### How it is built

| Piece | What it does |
| --- | --- |
| `firewall` service | Runs as root with `NET_ADMIN`. Owns the network namespace, applies iptables/ip6tables + ipset rules from the allowlist, verifies that `example.com` is blocked, then idles. If anything fails it exits, and `app` never starts. |
| `app` service | Joins the firewall's network namespace. Runs as `node`, has no sudo, no `NET_ADMIN`, and `no-new-privileges`. Even `docker exec -u root` here can't change the rules. |
| Mounts | Only the project folder. `node_modules`, `.next` and `~/.claude` are container-only volumes. No home directory, `~/.ssh` or Docker socket. |
| Memory | `app` 1.5 GiB, `db` 256 MiB, `firewall` 64 MiB, sized for a 2 GiB Colima VM. Raise `mem_limit` in `.devcontainer/compose.yml` if `next build` gets killed (exit 137). |
| Versions | Node, pnpm and Claude Code are pinned as build args in `.devcontainer/Dockerfile`. `check.sh` fails if Node or pnpm drift from `.nvmrc` / `packageManager`. Claude Code auto-update and telemetry are off. |

### Changing the allowlist

Edit `.devcontainer/allowlist.txt` (one domain, CIDR or `@github-meta` per
line), then rebuild: `docker compose up -d --build --wait`, or "Rebuild
Container" in VS Code. The list is baked into the image, so editing the file
inside a running container changes nothing until a person rebuilds.

Domains are resolved to IPs once, at container start. Hosts on shared CDNs
(GitHub's download hosts, npm) can move; restart the container if one starts
failing. The allowlist matches IP addresses, so any other site on an allowed
CDN IP is reachable too. DNS queries are allowed to any server.

### GitHub token

Never mount or forward your own credentials. Use a fine-grained personal
access token limited to this one repository:

- Repository access: **Only select repositories**, this repo.
- Permissions: **Contents** read/write, **Pull requests** read/write (only if
  the agent opens PRs). Metadata read is added automatically. Nothing else.
- A short expiry.

Inside the container, keep it in git's in-memory cache. It is never written
to disk and is gone when the container stops:

```sh
git config --global credential.helper 'cache --timeout=28800'
git push    # username: anything; password: the token
```

### Host credentials

VS Code Dev Containers forwards your SSH agent and git credentials into the
container by default, and has no documented setting to turn that off. The
template undoes it inside the container: git ignores `/etc/gitconfig`, where
VS Code puts its helper; the forwarding environment variables are blanked; and
on every attach a script removes the forwarded SSH socket and any forwarded
credential helper. `check.sh` verifies all of this. For unattended agent
runs, prefer `docker compose exec`, which forwards nothing.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` / `pnpm build` / `pnpm start` | Next.js, with telemetry disabled |
| `pnpm verify` | lint + typecheck + unit tests (no database) |
| `pnpm test:integration` | DB integration tests against `TEST_DATABASE_URL`; migrates it first |
| `pnpm db:migrate` | apply committed migrations in `drizzle/` to `DATABASE_URL` (safe to rerun) |
| `pnpm db:generate` | generate a new migration after changing `src/db/schema.ts` |

## Databases

The dev database (`harness_template_dev`) and the test database (`harness_template_test`) are separate.
Integration tests use only `TEST_DATABASE_URL`, and refuse to run if its database
name doesn't end in `_test` or if it matches `DATABASE_URL`.

The test database is created by `docker/postgres/init/` the first time the volume
is created. If you already have a volume from before, run
`docker compose down -v` and start again.

## Gates

- **Claude Code `Stop` hook** (`.claude/settings.json`, `.claude/hooks/stop-verify.mjs`):
  when the agent tries to finish, runs `pnpm verify` and blocks the stop while
  it fails, passing the output back. It skips when the working tree hasn't
  changed since the last run. After three consecutive red rounds it lets the
  agent stop and says verify is still failing; the counter resets on a green
  run and on each new prompt. State is kept in `.git/claude-verify-gate.json`.
- **git pre-commit** (`.githooks/pre-commit`): ESLint on staged files plus a
  project-wide typecheck. `pnpm install` turns it on (`core.hooksPath`).
- **Claude Code secrets hook** (`PreToolUse`, `.claude/hooks/protect-secrets.mjs`):
  blocks the agent from reading, editing or writing protected paths, and
  blocks shell commands that obviously touch them (`cat`, `less`, `head`,
  `tail`, `grep`, `sed`, `cp`, `mv`, `rm`, redirections, and more) plus bare
  `env` and `printenv`. The agent gets the reason; the action doesn't run.
  If the hook itself errors, it blocks. Protected by default:
  - secrets: `.env`, `.env.*` (not `.env.example`), `*.pem`, `*.key`,
    `id_rsa*`, `id_ed25519*`, `~/.claude/.credentials.json`, `/proc/*/environ`
  - gate files: `.claude/settings.json`, `.claude/settings.local.json`,
    `.claude/hooks/**` (hooks, their tests and the list itself), `.githooks/**`,
    the firewall scripts and `.devcontainer/allowlist.txt`

  To protect more, add gitignore-style patterns to
  `.claude/hooks/protected-paths.json` (syntax is in the file). Only a
  person can do that, because the list is a gate file. `pnpm test:hooks`
  checks every entry automatically.

`pnpm test:hooks` runs both Claude Code hooks with sample inputs: the
secrets hook against blocked and allowed tool calls, and the `Stop` hook
against a throwaway project with a failing unit test.

### What the secrets protection does not do

Be honest with yourself about these limits:

- **Shell blocking is best effort.** It matches the command line; it
  doesn't run a shell. `node -e`, `python -c`, unusual commands and
  variables get past it. File tools (Read, Edit, Write, ...) are checked
  exactly, including through symlinks.
- **GitHub is an allowed exit path.** The allowlist limits where data can
  go, but anything the agent can read could leave through a push, a gist or
  an issue comment.
- **The real limits** are what the container can see (only the project
  folder, no host home, SSH agent or credentials; see [Host credentials](#host-credentials))
  and what the repo-scoped token can do (see [GitHub token](#github-token)).
  Don't put a secret in the project folder that the agent mustn't have.
- `.env` and the other `.env*` files are git-ignored; only `.env.example`
  (placeholder values) is committed. Scanning commits for secrets happens
  in CI, not in a local hook.
