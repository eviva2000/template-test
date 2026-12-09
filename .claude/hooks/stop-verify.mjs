#!/usr/bin/env node
// Claude Code test gate (AC-6.2, 6.3, 6.4, 6.6).
//
//   node stop-verify.mjs          Stop hook: run `pnpm verify`, block the stop while it fails.
//   node stop-verify.mjs reset    UserPromptSubmit hook: reset the red-round counter.
//
// Skip: the working tree is fingerprinted as a git tree hash (tracked and
// untracked files, .gitignore respected). If it matches the last verify run,
// nothing runs: a green result lets the agent stop, a red one counts as
// another red round with the stored output.
//
// Loop guard: up to MAX_RED_ROUNDS consecutive red stops are blocked. The next
// one is let through with a message that verify is still failing. The counter
// resets on a green verify and on every new user prompt.
//
// State lives in the git directory, outside the working tree, so writing it
// doesn't change the fingerprint and it is never committed.

import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const MAX_RED_ROUNDS = 3;
const OUTPUT_LIMIT = 12_000; // characters of verify output passed back to the agent

const projectDir = resolve(process.env.CLAUDE_PROJECT_DIR ?? process.cwd());

function git(args, env = process.env) {
  return execFileSync("git", args, { cwd: projectDir, env, encoding: "utf8" }).trim();
}

const statePath = join(resolve(projectDir, git(["rev-parse", "--git-dir"])), "claude-verify-gate.json");

function readState() {
  try {
    return JSON.parse(readFileSync(statePath, "utf8"));
  } catch {
    return { fingerprint: null, passed: false, output: "", redRounds: 0 };
  }
}

function writeState(state) {
  writeFileSync(statePath, JSON.stringify(state, null, 2) + "\n");
}

// Tree hash of the working tree as it would be committed with `git add -A`.
// Uses a throwaway copy of the index, so the real staging area is untouched.
function fingerprint() {
  const dir = mkdtempSync(join(tmpdir(), "verify-gate-"));
  try {
    const index = join(dir, "index");
    const realIndex = resolve(projectDir, git(["rev-parse", "--git-path", "index"]));
    if (existsSync(realIndex)) copyFileSync(realIndex, index);
    const env = { ...process.env, GIT_INDEX_FILE: index };
    git(["add", "-A"], env);
    return git(["write-tree"], env);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runVerify() {
  const result = spawnSync("pnpm", ["verify"], {
    cwd: projectDir,
    encoding: "utf8",
    env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1" },
    maxBuffer: 64 * 1024 * 1024,
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}${result.error ? String(result.error) : ""}`;
  return { passed: result.status === 0, output };
}

function tail(text) {
  return text.length <= OUTPUT_LIMIT ? text : `[... earlier output cut ...]\n${text.slice(-OUTPUT_LIMIT)}`;
}

function emit(obj) {
  if (obj) process.stdout.write(JSON.stringify(obj) + "\n");
  process.exit(0);
}

if (process.argv[2] === "reset") {
  writeState({ ...readState(), redRounds: 0 });
  emit();
}

const state = readState();
const current = fingerprint();

let passed;
let output;
if (state.fingerprint === current) {
  ({ passed, output } = state);
} else {
  ({ passed, output } = runVerify());
}

if (passed) {
  writeState({ fingerprint: current, passed: true, output: "", redRounds: 0 });
  emit();
}

const redRounds = (state.redRounds ?? 0) + 1;

if (redRounds > MAX_RED_ROUNDS) {
  writeState({ fingerprint: current, passed: false, output, redRounds: 0 });
  emit({
    systemMessage:
      `pnpm verify is STILL FAILING after ${MAX_RED_ROUNDS} red rounds. ` +
      `The stop hook is letting the agent stop anyway; the work is not green.`,
  });
}

writeState({ fingerprint: current, passed: false, output, redRounds });
emit({
  decision: "block",
  reason:
    `pnpm verify failed (red round ${redRounds} of ${MAX_RED_ROUNDS}). ` +
    `Fix the failures below, then finish again.\n\n${tail(output)}`,
});
