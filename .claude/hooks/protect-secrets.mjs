#!/usr/bin/env node
// Claude Code PreToolUse secrets hook (AC-7.1 to 7.5).
//
// Reads the hook input (JSON) on stdin and blocks the tool call, with exit
// code 2 and a reason on stderr, when it would touch a protected path:
//
//   - File tools (Read, Edit, Write, NotebookEdit, Grep, ...): any
//     `file_path`, `notebook_path` or `path` input that is protected.
//   - Bash: commands that obviously read or change a protected path (cat,
//     head, grep, sed, cp, mv, rm, ... and redirections), plus bare `env`
//     and `printenv`.
//
// The protected list lives in protected-paths.json next to this file. It is a
// gate file itself, so the agent can't edit it.
//
// LIMITS: the Bash check is a best-effort pattern match on the command line.
// It does not run a shell. Interpreters (`node -e`, `python -c`), variables
// other than $HOME/$PWD, and many other tricks get past it. The real limits
// are what the container can see and what the repo-scoped token can do.
//
// Fails closed: if this script errors, the tool call is blocked.

import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const hookDir = dirname(fileURLToPath(import.meta.url));
const configPath = join(hookDir, "protected-paths.json");
const home = homedir();

// ---------------------------------------------------------------------------
// Protected-path matching

function globToRegExp(glob) {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      // `**/` matches zero or more directories, a trailing `**` anything.
      if (glob[i + 2] === "/") {
        re += "(?:.*/)?";
        i += 2;
      } else {
        re += ".*";
        i += 1;
      }
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`, "i");
}

export function loadRules(projectDir, file = configPath) {
  const { protected: entries } = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(entries)) throw new Error(`${file}: "protected" must be an array`);
  return entries.map((raw) => {
    const negate = raw.startsWith("!");
    let pattern = negate ? raw.slice(1) : raw;
    let scope;
    if (pattern.startsWith("~/")) {
      scope = "absolute";
      pattern = join(home, pattern.slice(2));
    } else if (pattern.startsWith("/")) {
      scope = "absolute";
    } else if (pattern.includes("/")) {
      scope = "project";
    } else {
      scope = "name";
    }
    const regexes = [globToRegExp(pattern)];
    // `dir/**` also protects `dir` itself (so `rm -r dir` is caught).
    if (pattern.endsWith("/**")) regexes.push(globToRegExp(pattern.slice(0, -3)));
    // Literal directory part before the first wildcard, for ancestor checks.
    const literal = pattern.split(/[*?]/)[0];
    const prefix = scope === "name" ? null : literal.includes("/") ? literal.slice(0, literal.lastIndexOf("/")) : "";
    return { raw, negate, scope, regexes, prefix };
  });
}

function ruleMatches(rule, abs, projectDir) {
  let subject;
  if (rule.scope === "name") subject = basename(abs);
  else if (rule.scope === "absolute") subject = abs;
  else {
    const rel = relative(projectDir, abs);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return false;
    subject = rel.split(sep).join("/");
  }
  return rule.regexes.some((re) => re.test(subject));
}

// Returns the matching rule's text if `abs` is protected, else null.
function protectedBy(abs, rules, projectDir) {
  let hit = null;
  for (const rule of rules) {
    if (ruleMatches(rule, abs, projectDir)) hit = rule.negate ? null : rule.raw;
  }
  return hit;
}

function candidates(abs) {
  const out = [abs];
  try {
    const real = realpathSync(abs);
    if (real !== abs) out.push(real); // follow symlinks to their target
  } catch {
    // doesn't exist yet: nothing to follow
  }
  return out;
}

export function checkPath(p, ctx) {
  if (typeof p !== "string" || p === "") return null;
  const abs = resolve(ctx.cwd, expandHome(p));
  for (const c of candidates(abs)) {
    const rule = protectedBy(c, ctx.rules, ctx.projectDir);
    if (rule) return { path: p, rule };
  }
  return null;
}

// True if `abs` is a directory that contains a project or absolute protected
// path, e.g. `.claude` or `.devcontainer`. Used for rm/mv/cp, which act on
// whole trees.
function containsProtected(abs, ctx) {
  for (const rule of ctx.rules) {
    if (rule.negate || rule.prefix === null) continue;
    const base = rule.scope === "project" ? resolve(ctx.projectDir, rule.prefix) : resolve(rule.prefix || "/");
    const rel = relative(abs, base);
    if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) return rule.raw;
  }
  return null;
}

function expandHome(p) {
  if (p === "~") return home;
  if (p.startsWith("~/")) return join(home, p.slice(2));
  return p;
}

// ---------------------------------------------------------------------------
// Shell command scanning (best effort)

const OPS = new Set([";", "&&", "||", "|", "|&", "&", "\n", "(", ")"]);
const HEREDOC = new Set(["<<", "<<-", "<<<"]);

// Splits a command line into words and operators. Quotes and backslashes are
// honoured; the contents of $(...) and `...` are returned separately so they
// can be scanned as commands of their own.
export function tokenize(cmd) {
  const tokens = [];
  const nested = [];
  let word = null;
  const push = () => {
    if (word !== null) tokens.push({ type: "word", value: word });
    word = null;
  };
  const readUntilClose = (start) => {
    // Returns [inner, indexAfterClose] for a $( ... ) starting at `start` (the "(").
    let depth = 0;
    for (let j = start; j < cmd.length; j++) {
      if (cmd[j] === "(") depth++;
      else if (cmd[j] === ")" && --depth === 0) return [cmd.slice(start + 1, j), j + 1];
    }
    return [cmd.slice(start + 1), cmd.length];
  };

  for (let i = 0; i < cmd.length; ) {
    const c = cmd[i];
    if (c === "\\" && i + 1 < cmd.length) {
      if (cmd[i + 1] !== "\n") word = (word ?? "") + cmd[i + 1];
      i += 2;
    } else if (c === "'") {
      const end = cmd.indexOf("'", i + 1);
      const stop = end === -1 ? cmd.length : end;
      word = (word ?? "") + cmd.slice(i + 1, stop);
      i = stop + 1;
    } else if (c === '"') {
      let j = i + 1;
      word = word ?? "";
      while (j < cmd.length && cmd[j] !== '"') {
        if (cmd[j] === "\\" && j + 1 < cmd.length) {
          word += cmd[j + 1];
          j += 2;
        } else if (cmd[j] === "$" && cmd[j + 1] === "(") {
          const [inner, next] = readUntilClose(j + 1);
          nested.push(inner);
          j = next;
        } else if (cmd[j] === "`") {
          const end = cmd.indexOf("`", j + 1);
          const stop = end === -1 ? cmd.length : end;
          nested.push(cmd.slice(j + 1, stop));
          j = stop + 1;
        } else {
          word += cmd[j++];
        }
      }
      i = j + 1;
    } else if (c === "$" && cmd[i + 1] === "(") {
      push();
      const [inner, next] = readUntilClose(i + 1);
      nested.push(inner);
      tokens.push({ type: "op", value: ";" });
      i = next;
    } else if (c === "`") {
      push();
      const end = cmd.indexOf("`", i + 1);
      const stop = end === -1 ? cmd.length : end;
      nested.push(cmd.slice(i + 1, stop));
      tokens.push({ type: "op", value: ";" });
      i = stop + 1;
    } else if (c === " " || c === "\t" || c === "\r") {
      push();
      i++;
    } else if (c === ">" || c === "<" || (c === "&" && cmd[i + 1] === ">")) {
      // A word made only of digits right before > or < is a file descriptor.
      if (word !== null && /^\d+$/.test(word)) word = null;
      push();
      const m = /^(?:&>>|&>|>>|>\||>&|>|<<<|<<-|<<|<>|<&|<)/.exec(cmd.slice(i));
      tokens.push({ type: "redirect", value: m[0] });
      i += m[0].length;
    } else {
      const two = cmd.slice(i, i + 2);
      if (two === "&&" || two === "||" || two === "|&" || two === ";;") {
        push();
        tokens.push({ type: "op", value: two === ";;" ? ";" : two });
        i += 2;
      } else if (OPS.has(c)) {
        push();
        tokens.push({ type: "op", value: c });
        i++;
      } else {
        word = (word ?? "") + c;
        i++;
      }
    }
  }
  push();
  return { tokens, nested };
}

function expandVars(w, ctx) {
  return expandHome(w)
    .replace(/\$\{HOME\}|\$HOME\b/g, home)
    .replace(/\$\{PWD\}|\$PWD\b/g, ctx.cwd);
}

// Commands that read, print, copy, move, delete or edit the files they are given.
const FILE_COMMANDS = new Set(
  (
    "cat tac nl less more most head tail grep egrep fgrep rg ag ack sed awk gawk mawk cut sort uniq " +
    "strings od xxd hexdump base64 base32 diff cmp comm paste fold column jq yq " +
    "cp mv rm ln install rsync scp tee touch truncate chmod chown chgrp dd shred unlink " +
    "vi vim nvim view nano emacs ed ex source . tar zip unzip gzip gunzip bzip2 xz zcat curl wget"
  ).split(" "),
);
// Of those, the ones that act on whole directory trees.
const TREE_COMMANDS = new Set(["cp", "mv", "rm", "rsync", "scp", "chmod", "chown", "chgrp", "tar", "zip", "shred"]);
const GIT_FILE_SUBCOMMANDS = new Set(["add", "rm", "mv", "checkout", "restore", "show", "cat-file", "stash"]);
const WRAPPERS = new Set(["sudo", "doas", "command", "builtin", "exec", "nohup", "time", "nice", "ionice", "stdbuf"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"]);

function argCandidates(w) {
  const out = [w];
  const eq = w.indexOf("=");
  if (eq !== -1) out.push(w.slice(eq + 1)); // --file=.env, if=.env
  if (w.startsWith("@")) out.push(w.slice(1)); // curl -d @.env
  return out.filter(Boolean);
}

// Expands a shell glob argument (e.g. `.env*`, `keys/*.pem`) against the
// filesystem, one level deep.
function globMatches(w, ctx) {
  if (!/[*?[]/.test(w)) return [];
  const abs = resolve(ctx.cwd, w);
  const dir = dirname(abs);
  if (/[*?[]/.test(dir)) return [];
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  const re = new RegExp(
    "^" +
      basename(abs)
        .replace(/[.+^${}()|\\]/g, "\\$&")
        .replace(/\*/g, ".*")
        .replace(/\?/g, ".") +
      "$",
  );
  return entries.filter((e) => re.test(e)).map((e) => join(dir, e));
}

function checkArg(w, ctx, { tree = false } = {}) {
  for (const cand of argCandidates(w)) {
    const hit = checkPath(cand, ctx);
    if (hit) return hit;
    for (const m of globMatches(cand, ctx)) {
      const g = checkPath(m, ctx);
      if (g) return { path: w, rule: g.rule };
    }
    if (tree) {
      const rule = containsProtected(resolve(ctx.cwd, cand), ctx);
      if (rule) return { path: w, rule };
    }
  }
  return null;
}

function splitSegments(tokens) {
  const segments = [];
  let cur = { words: [], redirects: [] };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === "op") {
      segments.push(cur);
      cur = { words: [], redirects: [] };
    } else if (t.type === "redirect") {
      const target = tokens[i + 1];
      if (target?.type === "word") {
        i++;
        if (!HEREDOC.has(t.value) && !/^\d+-?$|^-$/.test(target.value)) cur.redirects.push(target.value);
      }
    } else {
      cur.words.push(t.value);
    }
  }
  segments.push(cur);
  return segments.filter((s) => s.words.length || s.redirects.length);
}

const isAssignment = (w) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w);

function checkSegment(seg, ctx, depth) {
  for (const r of seg.redirects) {
    const hit = checkArg(expandVars(r, ctx), ctx);
    if (hit) return { ...hit, why: "redirection" };
  }

  let words = seg.words.map((w) => expandVars(w, ctx));
  // Leading variable assignments: FOO=bar cmd ...
  while (words.length && isAssignment(words[0])) words = words.slice(1);

  // Strip wrappers that run another command.
  for (let guard = 0; guard < 10 && words.length; guard++) {
    const cmd = basename(words[0]);
    if (WRAPPERS.has(cmd)) {
      words = words.slice(1);
      while (words.length && words[0].startsWith("-")) words = words.slice(1);
    } else if (cmd === "timeout") {
      words = words.slice(1);
      while (words.length && words[0].startsWith("-")) words = words.slice(1);
      words = words.slice(1); // duration
    } else if (cmd === "xargs") {
      words = words.slice(1);
      while (words.length && words[0].startsWith("-")) words = words.slice(1);
    } else if (cmd === "env") {
      words = words.slice(1);
      while (words.length && (words[0].startsWith("-") || isAssignment(words[0]))) {
        const opt = words[0];
        words = words.slice(1);
        if ((opt === "-u" || opt === "--unset" || opt === "-C" || opt === "--chdir") && words.length) {
          words = words.slice(1);
        }
      }
      if (!words.length) return { why: "env", path: "env", rule: "bare env prints every environment variable" };
    } else break;
  }
  if (!words.length) return null;

  const cmd = basename(words[0]);
  const args = words.slice(1);

  if (cmd === "printenv") return { why: "env", path: "printenv", rule: "printenv prints environment variables" };

  if (SHELLS.has(cmd)) {
    const c = args.findIndex((a) => /^-[a-z]*c[a-z]*$/.test(a));
    if (c !== -1 && args[c + 1] !== undefined) return checkCommand(args[c + 1], ctx, depth + 1);
    // `bash script.sh`: the script itself is just a file being run.
    return null;
  }
  if (cmd === "eval") return checkCommand(args.join(" "), ctx, depth + 1);

  if (cmd === "git") {
    let i = 0;
    while (i < args.length && args[i].startsWith("-")) i += args[i] === "-C" || args[i] === "-c" ? 2 : 1;
    if (!GIT_FILE_SUBCOMMANDS.has(args[i])) return null;
    for (const a of args.slice(i + 1)) {
      // `git show HEAD:.env`
      const hit = checkArg(a, ctx) ?? (a.includes(":") ? checkArg(a.slice(a.indexOf(":") + 1), ctx) : null);
      if (hit) return { ...hit, why: `git ${args[i]}` };
    }
    return null;
  }

  if (FILE_COMMANDS.has(cmd)) {
    const tree = TREE_COMMANDS.has(cmd);
    for (const a of args) {
      if (a === "-" || a === "--") continue;
      const hit = checkArg(a, ctx, { tree });
      if (hit) return { ...hit, why: cmd };
    }
  }
  return null;
}

export function checkCommand(command, ctx, depth = 0) {
  if (depth > 5) return null;
  const { tokens, nested } = tokenize(command);
  for (const seg of splitSegments(tokens)) {
    const hit = checkSegment(seg, ctx, depth);
    if (hit) return hit;
  }
  for (const inner of nested) {
    const hit = checkCommand(inner, ctx, depth + 1);
    if (hit) return hit;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Hook entry point

const PATH_KEYS = ["file_path", "notebook_path", "path"];

export function evaluate(input, projectDir) {
  const ctx = {
    projectDir,
    cwd: resolve(projectDir, typeof input.cwd === "string" ? input.cwd : projectDir),
    rules: loadRules(projectDir),
  };
  const tool = input.tool_name ?? "";
  const toolInput = input.tool_input ?? {};

  if (tool === "Bash" && typeof toolInput.command === "string") {
    const hit = checkCommand(toolInput.command, ctx);
    if (!hit) return null;
    if (hit.why === "env") {
      return `Blocked by the secrets hook: \`${hit.path}\` would print environment variables, which can hold secrets (${hit.rule}). Read the variable names you need from .env.example instead.`;
    }
    return explain(`this command (${hit.why}) touches \`${hit.path}\``, hit.rule);
  }

  for (const key of PATH_KEYS) {
    const hit = checkPath(toolInput[key], ctx);
    if (hit) return explain(`${tool || "this tool"} on \`${hit.path}\``, hit.rule);
  }
  return null;
}

function explain(what, rule) {
  return (
    `Blocked by the secrets hook: ${what}, which is protected (matches \`${rule}\` in .claude/hooks/protected-paths.json). ` +
    `Secret files and the gate files (Claude settings, hook scripts, firewall script, allowlist) are off limits to the agent. ` +
    `Do not try to work around this. If the task really needs this file, stop and ask the human.`
  );
}

function main() {
  const projectDir = resolve(process.env.CLAUDE_PROJECT_DIR ?? process.cwd());
  let reason;
  try {
    const raw = readFileSync(0, "utf8");
    reason = evaluate(JSON.parse(raw), projectDir);
  } catch (err) {
    reason = `Blocked by the secrets hook: it failed (${err?.message ?? err}), so the tool call is blocked to be safe. Tell the human.`;
  }
  if (reason) {
    process.stderr.write(reason + "\n");
    process.exit(2);
  }
  process.exit(0);
}

if (process.argv[1] && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
