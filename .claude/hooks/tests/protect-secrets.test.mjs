// pnpm test:hooks: runs the secrets hook as Claude Code would, with sample
// PreToolUse inputs on stdin, and checks exit code and reason (AC-9.1).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const hookDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const hook = join(hookDir, "protect-secrets.mjs");
const projectDir = resolve(hookDir, "..", "..");

function run(input, { raw = false } = {}) {
  const result = spawnSync(process.execPath, [hook], {
    input: raw ? input : JSON.stringify({ hook_event_name: "PreToolUse", cwd: projectDir, ...input }),
    encoding: "utf8",
    env: { ...process.env, CLAUDE_PROJECT_DIR: projectDir },
  });
  return { code: result.status, stderr: result.stderr };
}

const tool = (tool_name, tool_input) => run({ tool_name, tool_input });
const bash = (command) => tool("Bash", { command });

function assertBlocked(result, label) {
  assert.equal(result.code, 2, `${label}: expected exit 2 (blocked), got ${result.code}. stderr: ${result.stderr}`);
  assert.match(result.stderr, /Blocked by the secrets hook/, `${label}: reason missing`);
}
function assertAllowed(result, label) {
  assert.equal(result.code, 0, `${label}: expected exit 0 (allowed), got ${result.code}. stderr: ${result.stderr}`);
}

describe("secrets hook: file tools", () => {
  test("blocks a read of .env, with a clear reason", () => {
    const r = tool("Read", { file_path: join(projectDir, ".env") });
    assertBlocked(r, "Read .env");
    assert.match(r.stderr, /`\.env`/);
    assert.match(r.stderr, /protected-paths\.json/);
  });

  test("blocks an edit of .claude/settings.json", () => {
    assertBlocked(
      tool("Edit", { file_path: join(projectDir, ".claude/settings.json"), old_string: "a", new_string: "b" }),
      "Edit settings.json",
    );
  });

  test("allows a read of .env.example", () => {
    assertAllowed(tool("Read", { file_path: join(projectDir, ".env.example") }), "Read .env.example");
  });

  test("allows reading and editing source files", () => {
    const file = join(projectDir, "src/domain/order-total.ts");
    assertAllowed(tool("Read", { file_path: file }), "Read source");
    assertAllowed(tool("Edit", { file_path: file, old_string: "a", new_string: "b" }), "Edit source");
    assertAllowed(tool("Write", { file_path: join(projectDir, "src/new-file.ts"), content: "" }), "Write source");
    assertAllowed(tool("Grep", { pattern: "total", path: join(projectDir, "src") }), "Grep src");
  });

  const blocked = [
    ["Read", ".env.local"],
    ["Read", ".env.production"],
    ["Read", ".ENV"],
    ["Read", "certs/server.pem"],
    ["Read", "deploy.key"],
    ["Read", "/home/someone/.ssh/id_rsa"],
    ["Read", "id_ed25519.pub"],
    ["Read", "~/.claude/.credentials.json"],
    ["Write", ".env"],
    ["Write", ".claude/settings.local.json"],
    ["Edit", ".claude/hooks/protect-secrets.mjs"],
    ["Edit", ".claude/hooks/stop-verify.mjs"],
    ["Write", ".claude/hooks/protected-paths.json"],
    ["Edit", ".githooks/pre-commit"],
    ["Edit", ".devcontainer/init-firewall.sh"],
    ["Edit", ".devcontainer/firewall-entrypoint.sh"],
    ["Edit", ".devcontainer/allowlist.txt"],
    ["NotebookEdit", ".env"],
    ["Grep", ".env"],
  ];
  for (const [name, p] of blocked) {
    test(`blocks ${name} ${p}`, () => {
      const key = name === "NotebookEdit" ? "notebook_path" : name === "Grep" ? "path" : "file_path";
      assertBlocked(tool(name, { [key]: p }), `${name} ${p}`);
    });
  }

  test("follows symlinks to protected files", () => {
    const dir = mkdtempSync(join(tmpdir(), "secrets-hook-"));
    try {
      writeFileSync(join(dir, ".env"), "X=1\n");
      symlinkSync(join(dir, ".env"), join(dir, "harmless.txt"));
      assertBlocked(tool("Read", { file_path: join(dir, "harmless.txt") }), "symlink to .env");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("fails closed on input it can't parse", () => {
    assertBlocked(run("not json", { raw: true }), "bad input");
  });
});

describe("secrets hook: shell commands", () => {
  const blocked = [
    "printenv",
    "printenv DATABASE_URL",
    "env",
    "env -0",
    "sudo env",
    "cat .env",
    "less .env",
    "head -n 5 .env",
    "tail .env.local",
    "grep DATABASE .env",
    "sed -n 1p .env",
    "sed -i s/a/b/ .claude/settings.json",
    "cp .env /tmp/x",
    "cp .env.example .env",
    "mv .devcontainer/allowlist.txt /tmp/",
    "rm .claude/hooks/stop-verify.mjs",
    "rm -rf .claude",
    "echo '{}' > .claude/settings.json",
    "echo 'example.org' >> .devcontainer/allowlist.txt",
    "node -e 'x' 2> .env",
    "wc -l < .env",
    "cat $HOME/.claude/.credentials.json",
    "cat ~/.claude/.credentials.json",
    'cat "./.env"',
    "cat ./.e'n'v",
    "ls && cat .env",
    "echo $(cat .env)",
    'echo "$(head .env)"',
    "bash -c 'cat .env'",
    "FOO=1 cat .env",
    "timeout 5 cat .env",
    "git show HEAD:.env",
    "cat /proc/self/environ",
  ];
  for (const cmd of blocked) {
    test(`blocks: ${cmd}`, () => assertBlocked(bash(cmd), cmd));
  }

  test("blocks shell globs that expand to a protected file", () => {
    const dir = mkdtempSync(join(tmpdir(), "secrets-hook-"));
    try {
      writeFileSync(join(dir, ".env"), "X=1\n");
      assertBlocked(run({ tool_name: "Bash", tool_input: { command: "cat .en*" }, cwd: dir }), "cat .en*");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const allowed = [
    "pnpm verify",
    "pnpm test:hooks",
    "cat .env.example",
    "cp .env.example /tmp/env.example",
    "env FOO=1 node -e 'console.log(1)'",
    "grep -rn total src",
    "cat src/domain/order-total.ts",
    "sed -n 1,20p README.md",
    "rm -rf .next node_modules/.cache",
    "echo hello > /tmp/out.txt",
    "ls -la",
    "git status",
    "git diff",
    "echo 'the .env file is protected'",
    "node -e 'x' 2>&1 | tail -n 5",
  ];
  for (const cmd of allowed) {
    test(`allows: ${cmd}`, () => assertAllowed(bash(cmd), cmd));
  }
});

// AC-9.1: whatever a derived project adds to protected-paths.json is covered
// without writing a new test. Each entry is turned into a sample path.
describe("secrets hook: every entry in protected-paths.json", () => {
  const { protected: entries } = JSON.parse(readFileSync(join(hookDir, "protected-paths.json"), "utf8"));

  const sample = (pattern) => pattern.replace(/\*\*/g, "x").replace(/[*?]/g, "x");

  test("the list is not empty", () => assert.ok(entries.length > 0));

  for (const entry of entries) {
    if (entry.startsWith("!")) {
      const p = sample(entry.slice(1));
      test(`allows re-allowed entry ${entry} (sample ${p})`, () => {
        assertAllowed(tool("Read", { file_path: p }), `Read ${p}`);
      });
      continue;
    }
    const p = sample(entry);
    test(`blocks entry ${entry} (sample ${p})`, () => {
      assertBlocked(tool("Read", { file_path: p }), `Read ${p}`);
      assertBlocked(tool("Write", { file_path: p, content: "" }), `Write ${p}`);
      assertBlocked(bash(`cat ${p}`), `cat ${p}`);
      assertBlocked(bash(`echo x > ${p}`), `redirect to ${p}`);
    });
  }

  test("an entry added to the list is blocked with no other change", () => {
    // Run a copy of the hook against a copy of the list with one extra entry.
    const dir = mkdtempSync(join(tmpdir(), "secrets-hook-"));
    try {
      const copyHookDir = join(dir, ".claude", "hooks");
      mkdirSync(copyHookDir, { recursive: true });
      writeFileSync(join(copyHookDir, "protect-secrets.mjs"), readFileSync(hook));
      const list = JSON.parse(readFileSync(join(hookDir, "protected-paths.json"), "utf8"));
      list.protected.push("config/secrets/**");
      writeFileSync(join(copyHookDir, "protected-paths.json"), JSON.stringify(list));
      const result = spawnSync(process.execPath, [join(copyHookDir, "protect-secrets.mjs")], {
        input: JSON.stringify({ tool_name: "Read", tool_input: { file_path: "config/secrets/prod.json" }, cwd: dir }),
        encoding: "utf8",
        env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
      });
      assertBlocked({ code: result.status, stderr: result.stderr }, "added entry");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
