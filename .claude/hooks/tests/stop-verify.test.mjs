// pnpm test:hooks: runs the Stop hook against a throwaway git project whose
// `pnpm verify` is a single unit test, and checks the gate's behaviour
// (AC-6.2, 6.3, 6.4, 6.6, 9.1).

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const hook = resolve(dirname(fileURLToPath(import.meta.url)), "..", "stop-verify.mjs");

const FAILING = `import test from "node:test";\nimport assert from "node:assert/strict";\ntest("total", () => assert.equal(1 + 1, 3));\n`;
const PASSING = FAILING.replace("3)", "2)");

let project;
let runLog; // outside the project, so it doesn't change the tree fingerprint

// The fixture's `node --test` must not think it is a child of this test run,
// and its pnpm must not pick up this run's npm_* settings.
const cleanEnv = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => k !== "NODE_TEST_CONTEXT" && !/^npm_/i.test(k)),
);

function stop(...args) {
  const result = spawnSync(process.execPath, [hook, ...args], {
    input: JSON.stringify({ hook_event_name: args[0] === "reset" ? "UserPromptSubmit" : "Stop" }),
    encoding: "utf8",
    env: { ...cleanEnv, CLAUDE_PROJECT_DIR: project, VERIFY_RUN_LOG: runLog },
  });
  assert.equal(result.status, 0, `hook crashed: ${result.stderr}`);
  return result.stdout.trim() ? JSON.parse(result.stdout) : null;
}

const verifyRuns = () => readFileSync(runLog, "utf8").length;

describe("Stop hook", () => {
  before(() => {
    project = mkdtempSync(join(tmpdir(), "stop-hook-"));
    runLog = join(mkdtempSync(join(tmpdir(), "stop-hook-log-")), "runs");
    writeFileSync(runLog, "");
    execFileSync("git", ["init", "-q"], { cwd: project });
    writeFileSync(
      join(project, "package.json"),
      JSON.stringify({
        name: "stop-hook-fixture",
        private: true,
        scripts: {
          verify: `node -e "require('fs').appendFileSync(process.env.VERIFY_RUN_LOG, 'x')" && node --test`,
        },
      }),
    );
    writeFileSync(join(project, "total.test.mjs"), FAILING);
  });

  after(() => {
    rmSync(project, { recursive: true, force: true });
    rmSync(dirname(runLog), { recursive: true, force: true });
  });

  test("blocks the stop while a unit test fails, and passes the output back", () => {
    const out = stop();
    assert.equal(out?.decision, "block");
    assert.match(out.reason, /red round 1 of 3/);
    assert.match(out.reason, /total/); // the failing test's name is in the output
    assert.equal(verifyRuns(), 1);
  });

  test("blocks rounds 2 and 3 without rerunning verify on an unchanged tree", () => {
    assert.match(stop().reason, /red round 2 of 3/);
    assert.match(stop().reason, /red round 3 of 3/);
    assert.equal(verifyRuns(), 1);
  });

  test("lets the agent stop on the fourth attempt and says verify is still failing", () => {
    const out = stop();
    assert.notEqual(out?.decision, "block");
    assert.match(out.systemMessage, /STILL FAILING/);
  });

  test("a new user prompt resets the counter", () => {
    assert.match(stop().reason, /red round 1 of 3/);
    stop("reset");
    assert.match(stop().reason, /red round 1 of 3/);
  });

  test("lets the agent stop once the test passes", () => {
    writeFileSync(join(project, "total.test.mjs"), PASSING);
    const runs = verifyRuns();
    assert.equal(stop(), null);
    assert.equal(verifyRuns(), runs + 1);
  });

  test("skips verify when nothing changed since a green run", () => {
    const runs = verifyRuns();
    assert.equal(stop(), null);
    assert.equal(verifyRuns(), runs);
  });

  test("a green run resets the counter", () => {
    writeFileSync(join(project, "total.test.mjs"), FAILING);
    assert.match(stop().reason, /red round 1 of 3/);
  });
});
