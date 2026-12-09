#!/usr/bin/env node
// One-time project init (AC section 1). Usage, from the repo root:
//
//   pnpm init:project <name> [--yes]
//
// <name> is lowercase letters, digits and single hyphens, e.g. `my-shop`.
// The placeholder token is replaced in two spellings: `<token>` becomes
// <name> (package, README title, compose project, dev container) and the
// token with `_` for `-` becomes <name> with `_` for `-` (database names,
// which are Postgres identifiers).
//
// The token and the template-only paths are read from .github/template.json,
// which init deletes last. While that file exists, init has not run (AC-1.4).
// The token itself is never written in this script, so a search for it after
// init finds nothing (AC-1.3).
//
// Nothing here needs dependencies or the network. Only the optional branch
// protection step talks to GitHub, through `gh`, and only after you confirm.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync, readdirSync, rmdirSync } from "node:fs";
import { dirname } from "node:path";
import { createInterface } from "node:readline/promises";

const MARKER = ".github/template.json";
const CI_WORKFLOW = ".github/workflows/ci.yml";
const NAME_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
// Postgres identifiers are at most 63 bytes; the longest database name is `<name>_test`.
const MAX_NAME = 63 - "_test".length;

const root = git(["rev-parse", "--show-toplevel"], { allowFail: true }).stdout.trim();
if (!root) fail("Run this inside the project's git repository.");
process.chdir(root);

const args = process.argv.slice(2);
if (args.includes("-h") || args.includes("--help")) {
  console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(1, 11).join("\n").replace(/^\/\/ ?/gm, ""));
  process.exit(0);
}

// AC-1.4: second run does nothing.
if (!existsSync(MARKER)) {
  console.log(`Init has already run in this repo (${MARKER} is gone). Nothing to do.`);
  process.exit(0);
}

const yes = args.includes("--yes");
const unknown = args.filter((a) => a.startsWith("-") && a !== "--yes");
const positional = args.filter((a) => !a.startsWith("-"));
if (unknown.length) fail(`Unknown option: ${unknown.join(" ")}`);
if (positional.length !== 1) fail("Usage: pnpm init:project <name> [--yes]   (for example: pnpm init:project my-shop)");

const name = positional[0];
if (!NAME_RE.test(name) || name.length > MAX_NAME) {
  fail(`"${name}" is not a valid project name. Use lowercase letters, digits and single hyphens, start with a letter, at most ${MAX_NAME} characters.`);
}
const dbName = name.replaceAll("-", "_");

const marker = JSON.parse(readFileSync(MARKER, "utf8"));
const token = marker.placeholder;
const tokenDb = token.replaceAll("-", "_");
const templateOnly = [...marker.templateOnlyPaths];

if (git(["status", "--porcelain"]).stdout.trim()) {
  fail("The working tree has uncommitted changes. Commit or stash them first, so init's changes are one reviewable diff.");
}

// Guard against running in the template repo itself, when gh can tell us.
const repo = ghRepoInfo();
if (repo?.isTemplate) {
  fail(`${repo.nameWithOwner} is marked as a GitHub template repository. Init is for repos created from it ("Use this template"), not the template itself.`);
}

if (!yes) {
  if (!process.stdin.isTTY) fail("Not a terminal, so init can't ask for confirmation. Re-run with --yes if you mean it.");
  const ok = await confirm(`Initialise this repo as "${name}" (databases ${dbName}_dev / ${dbName}_test)? This rewrites files and removes template-only files.`);
  if (!ok) fail("Cancelled. Nothing changed.");
}

// 1. Replace placeholders in every tracked text file (AC-1.2, AC-1.3).
const tokenRe = new RegExp(escapeRe(token), "gi");
const tokenDbRe = new RegExp(escapeRe(tokenDb), "gi");
const templateBlockRe = /^[ \t]*<!-- template-only:start -->[\s\S]*?<!-- template-only:end -->[ \t]*\n?/gm;
const isTemplateOnly = (p) => p === MARKER || templateOnly.some((t) => p === t || p.startsWith(`${t}/`));

const tracked = git(["ls-files", "-z"]).stdout.split("\0").filter(Boolean);
const changed = [];
for (const path of tracked) {
  if (isTemplateOnly(path) || !existsSync(path)) continue;
  const buf = readFileSync(path);
  if (buf.includes(0)) continue; // binary
  const before = buf.toString("utf8");
  let after = before.replace(tokenDbRe, dbName).replace(tokenRe, name);
  if (path.endsWith(".md")) after = after.replace(templateBlockRe, "");
  if (after !== before) {
    writeFileSync(path, after);
    changed.push(path);
  }
}

// 2. Remove template-only files, the marker last (AC-1.2).
for (const p of templateOnly) {
  rmSync(p, { recursive: true, force: true });
  removeEmptyParents(p);
}
rmSync(MARKER);
removeEmptyParents(MARKER);

// 3. Check our own work: the token must be gone everywhere (AC-1.3).
const leftover = git(["grep", "-n", "-i", "-I", "-E", `${escapeRe(token)}|${escapeRe(tokenDb)}`, "--", "."], { allowFail: true }).stdout.trim();
if (leftover) {
  fail(`Init finished but the placeholder is still present. This is a bug in init; review with \`git diff\`:\n${leftover}`, 2);
}

console.log(`\nInitialised as "${name}".`);
console.log(`  Updated ${changed.length} file(s): ${changed.join(", ")}`);
console.log(`  Removed template-only files: ${templateOnly.join(", ")}, ${MARKER}`);

// 4. Branch protection for main (AC-1.2, AC-1.6).
await branchProtection();

console.log(`
Next steps:
  1. Review with \`git status\` and \`git diff\`, then commit.
  2. If you already made a .env, copy .env.example again: the database names changed.
  3. If a Postgres volume already exists, recreate it so ${dbName}_dev and ${dbName}_test exist:
     docker compose down -v && docker compose up -d db`);

// ---------------------------------------------------------------------------

async function branchProtection() {
  const checks = requiredChecks();
  const payload = {
    required_status_checks: { strict: false, contexts: checks },
    enforce_admins: true,
    required_pull_request_reviews: { required_approving_review_count: 0 },
    restrictions: null,
  };
  const body = JSON.stringify(payload, null, 2);
  const command = `gh api --method PUT "repos/{owner}/{repo}/branches/main/protection" --input - <<'JSON'\n${body}\nJSON`;

  console.log(`
Branch protection for main: a pull request is required, and these CI jobs must be green:
  ${checks.join("\n  ")}
Admins are included, so direct pushes to main are refused for everyone.
Command (run in this repo, after it is pushed to GitHub):

${command}
`);

  const ghReady = repo !== undefined;
  if (yes || !process.stdin.isTTY || !ghReady) {
    console.log(ghReady
      ? "Branch protection was NOT applied. Run the command above to apply it."
      : "Branch protection was NOT applied: `gh` is not installed, not signed in, or this repo isn't on GitHub yet. Run the command above once it is.");
    return;
  }
  if (!(await confirm(`Apply this branch protection to ${repo.nameWithOwner} now?`))) {
    console.log("Branch protection was NOT applied. Run the command above when you're ready.");
    return;
  }

  const put = spawnSync("gh", ["api", "--method", "PUT", "repos/{owner}/{repo}/branches/main/protection", "--input", "-"], {
    input: body,
    encoding: "utf8",
  });
  if (put.status !== 0) {
    const msg = `${put.stdout}\n${put.stderr}`;
    const planLimit = /upgrade to github pro|make this repository public|not available for (private|this)/i.test(msg)
      || (repo.visibility === "PRIVATE" && /HTTP 403/.test(msg));
    if (planLimit) {
      console.log(`Branch protection was NOT applied: ${repo.nameWithOwner} is private, and this account's GitHub plan doesn't allow branch protection or rulesets on private repos.
main is NOT protected. Either make the repo public, or move it to a plan that allows it (GitHub Pro, Team or Enterprise), then run the command above.
GitHub said: ${msg.trim().split("\n").filter(Boolean).at(-1)}`);
    } else {
      console.log(`Branch protection was NOT applied. GitHub said:\n${msg.trim()}`);
    }
    process.exitCode = 1;
    return;
  }

  // Report "applied" only when GitHub shows it.
  const get = spawnSync("gh", ["api", "repos/{owner}/{repo}/branches/main/protection"], { encoding: "utf8" });
  let applied = false;
  try {
    const current = JSON.parse(get.stdout);
    const have = current.required_status_checks?.contexts ?? [];
    applied = Boolean(current.required_pull_request_reviews) && checks.every((c) => have.includes(c));
  } catch { /* fall through */ }
  if (applied) {
    console.log(`Branch protection applied to main on ${repo.nameWithOwner} (checked by reading it back).`);
  } else {
    console.log("GitHub accepted the request, but reading the protection back didn't show it. Treat main as NOT protected and check the repo settings.");
    process.exitCode = 1;
  }
}

// The required checks are the CI job names (AC-8.1), read from the workflow so
// they can't drift. Job names are the only `name:` keys at four spaces of indent.
function requiredChecks() {
  const yml = readFileSync(CI_WORKFLOW, "utf8");
  const names = [...yml.matchAll(/^ {4}name: *(.+?) *$/gm)].map((m) => m[1].replace(/^(["'])(.*)\1$/, "$2"));
  if (!names.length) fail(`Found no job names in ${CI_WORKFLOW}.`);
  return names;
}

// undefined: gh missing, not signed in, or no GitHub remote. Never fatal.
function ghRepoInfo() {
  const r = spawnSync("gh", ["repo", "view", "--json", "nameWithOwner,isTemplate,visibility"], { encoding: "utf8" });
  if (r.error || r.status !== 0) return undefined;
  try { return JSON.parse(r.stdout); } catch { return undefined; }
}

async function confirm(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(es)?$/i.test((await rl.question(`${question} [y/N] `)).trim());
  } finally {
    rl.close();
  }
}

function git(argv, { allowFail = false } = {}) {
  const r = spawnSync("git", argv, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (!allowFail && (r.error || r.status !== 0)) fail(`git ${argv.join(" ")} failed:\n${r.stderr || r.error}`);
  return { stdout: r.stdout ?? "", status: r.status };
}

function removeEmptyParents(path) {
  for (let dir = dirname(path); dir !== "." && existsSync(dir) && readdirSync(dir).length === 0; dir = dirname(dir)) {
    rmdirSync(dir);
  }
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function fail(message, code = 1) {
  console.error(message);
  process.exit(code);
}
