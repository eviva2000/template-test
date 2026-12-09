#!/usr/bin/env bash
# In-container checks for AC section 4. Run as the agent user inside `app`:
#   docker compose exec app bash .devcontainer/check.sh
# Prints PASS/FAIL per check and exits non-zero if any check fails.
set -u
fails=0
pass() { printf 'PASS  %-7s %s\n' "$1" "$2"; }
fail() { printf 'FAIL  %-7s %s\n' "$1" "$2"; fails=$((fails + 1)); }

# Blocked requests must fail, and fast. Prints elapsed seconds.
blocked_within_10s() {
  local start end
  start=$(date +%s)
  if curl "$1" -sS --max-time 10 -o /dev/null https://example.com 2>/dev/null; then
    echo reachable; return 1
  fi
  end=$(date +%s); echo "$((end - start))s"
  [ $((end - start)) -lt 10 ]
}

# Image versions match the repo (AC-2.3 and the pnpm pin)
[ "$(node -v)" = "v$(tr -d '[:space:]' < /workspace/.nvmrc)" ] \
  && pass AC-2.3 "node $(node -v) matches .nvmrc" \
  || fail AC-2.3 "node $(node -v), .nvmrc says $(cat /workspace/.nvmrc)"
want_pnpm=$(node -p 'require("/workspace/package.json").packageManager.split("@")[1]')
[ "$(pnpm --version)" = "$want_pnpm" ] \
  && pass pnpm "pnpm $want_pnpm matches packageManager" \
  || fail pnpm "pnpm $(pnpm --version), packageManager says $want_pnpm"

# AC-4.4 allowed domain reachable
curl -fsS --max-time 10 -o /dev/null https://registry.npmjs.org/ \
  && pass AC-4.4 "registry.npmjs.org reachable" \
  || fail AC-4.4 "registry.npmjs.org not reachable"

# AC-4.5 blocked domain fails within 10s, IPv4 and IPv6
if t=$(blocked_within_10s -4); then pass AC-4.5 "example.com blocked over IPv4 ($t)"; else fail AC-4.5 "example.com over IPv4: $t"; fi
v6note=""
[ -z "$(ip -6 route show default 2>/dev/null)" ] \
  && v6note="; no IPv6 route here, ip6tables DROP policy is the backstop (verified at startup)"
if t=$(blocked_within_10s -6); then pass AC-4.5 "example.com blocked over IPv6 ($t$v6note)"; else fail AC-4.5 "example.com over IPv6: $t"; fi

# AC-4.6 Postgres reachable from the app container
if node -e '
  const s = require("net").connect(5432, "db");
  s.setTimeout(3000, () => process.exit(1));
  s.on("connect", () => process.exit(0)).on("error", () => process.exit(1));'; then
  pass AC-4.6 "db:5432 reachable"
else
  fail AC-4.6 "db:5432 not reachable"
fi

# AC-4.9 not root, no sudo, can't touch the firewall
[ "$(id -u)" != 0 ] && pass AC-4.9 "running as $(id -un) (uid $(id -u))" || fail AC-4.9 "running as root"
command -v sudo >/dev/null && fail AC-4.9 "sudo is installed" || pass AC-4.9 "no sudo"
if iptables -F OUTPUT 2>/dev/null || ip6tables -F OUTPUT 2>/dev/null || ipset flush allow4 2>/dev/null; then
  fail AC-4.9 "agent user can change firewall rules"
else
  pass AC-4.9 "agent user cannot change firewall rules"
fi
grep -q '^CapEff:[[:space:]]*0*$' /proc/self/status \
  && pass AC-4.9 "no effective capabilities" \
  || fail AC-4.9 "has capabilities: $(grep CapEff /proc/self/status)"

# AC-4.10 only the project folder from the host; no home, ~/.ssh or Docker socket
# Host folders arrive over a VM file-sharing filesystem (virtiofs on Colima/Docker
# Desktop, sshfs or 9p elsewhere). The fs type follows " - " in mountinfo.
# On a native Linux engine (a CI runner) a host folder is a plain bind of a disk
# filesystem; skip the engine's own binds (volumes, /etc/hosts and friends under
# its data root, and docker-init), which aren't host folders.
host_mounts=$(awk -F' - ' '{ split($1, a, " "); split($2, b, " "); fs = b[1]; root = a[4]; point = a[5]
    if (fs ~ /^(virtiofs|fuse\.sshfs|9p|fakeowner|grpcfuse|osxfs|fuse\.grpcfuse)$/) { print point; next }
    if (fs ~ /^(ext[234]|xfs|btrfs|zfs)$/ && root !~ /(^|\/)docker\/(volumes|containers)\// &&
        point !~ /\/docker-init$/) print point }' \
  /proc/self/mountinfo | sort -u)
[ "$host_mounts" = "/workspace" ] \
  && pass AC-4.10 "only host mount is /workspace" \
  || fail AC-4.10 "host mounts: $(echo $host_mounts)"
sock=$(find / -xdev \( -name docker.sock -o -name 'docker*.sock' \) 2>/dev/null | head -1)
[ -z "$sock" ] && [ ! -S /var/run/docker.sock ] \
  && pass AC-4.10 "no Docker socket" || fail AC-4.10 "Docker socket at ${sock:-/var/run/docker.sock}"
[ ! -e "$HOME/.ssh" ] && pass AC-4.10 "no ~/.ssh" || fail AC-4.10 "$HOME/.ssh exists"

# AC-4.11 no host credentials
out=$(ssh-add -l 2>&1); rc=$?
[ $rc -eq 2 ] && pass AC-4.11 "ssh-add -l: $out" || fail AC-4.11 "ssh-add -l ($rc): $out"
# A helper you set yourself for the repo-scoped token (AC-4.12) is fine;
# one forwarded from the host by VS Code is not. Also check /etc/gitconfig,
# which git ignores here (GIT_CONFIG_NOSYSTEM=1) but VS Code writes to.
helpers=$( { git config --show-origin --get-all credential.helper;
             GIT_CONFIG_NOSYSTEM=0 git config --system --get-all credential.helper; } 2>/dev/null)
forwarded=$(printf '%s\n' "$helpers" | grep -Ei 'vscode|remote-containers|osxkeychain')
[ -z "$forwarded" ] && pass AC-4.11 "no git credential helper from the host" \
  || fail AC-4.11 "host credential helper: $forwarded"
[ "${GIT_CONFIG_NOSYSTEM:-}" = 1 ] && pass AC-4.11 "git ignores /etc/gitconfig" \
  || fail AC-4.11 "GIT_CONFIG_NOSYSTEM is not set"
tokens=$(env | cut -d= -f1 | grep -Ei 'TOKEN|SECRET|PASSW|API_KEY|CREDENTIAL|AUTH_SOCK|ASKPASS' \
         | while read -r n; do [ -n "${!n}" ] && echo "$n"; done)
[ -z "$tokens" ] && pass AC-4.11 "env has no token-like variables" || fail AC-4.11 "env has: $(echo $tokens)"

# AC-4.13 Claude Code installed at the pinned version
want=$(sed -n 's/^ARG CLAUDE_CODE_VERSION=//p' /workspace/.devcontainer/Dockerfile)
got=$(claude --version 2>/dev/null | awk '{print $1}')
[ -n "$want" ] && [ "$got" = "$want" ] \
  && pass AC-4.13 "claude $got (pinned $want)" || fail AC-4.13 "claude '${got:-missing}', pinned '$want'"
curl -sS --max-time 10 -o /dev/null https://api.anthropic.com/ \
  && pass AC-4.13 "api.anthropic.com reachable" || fail AC-4.13 "api.anthropic.com not reachable"

echo
[ $fails -eq 0 ] && echo "All checks passed." || echo "$fails check(s) failed."
exit $((fails > 0))
