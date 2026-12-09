#!/usr/bin/env bash
# Default-deny outbound firewall for the dev container (AC-4.2 to AC-4.8).
# Runs as root from entrypoint.sh before any user or agent process starts.
# Any error exits non-zero, and entrypoint.sh then stops the container (AC-4.7).
set -euo pipefail

ALLOWLIST=${ALLOWLIST:-/etc/firewall/allowlist.txt}
BLOCKED_PROBE=${BLOCKED_PROBE:-example.com}
SET4=allow4
SET6=allow6

log() { echo "[firewall] $*"; }
die() { echo "[firewall] ERROR: $*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "must run as root"
[ -r "$ALLOWLIST" ] || die "allowlist not found: $ALLOWLIST"

add_addr() {
  case "$1" in
    *:*) ipset add -exist "$SET6" "$1" ;;
    *)   ipset add -exist "$SET4" "$1" ;;
  esac
}

# 1. Start from empty filter tables. The nat table is left alone: it holds
#    Docker's embedded-DNS rules (127.0.0.11).
for t in iptables ip6tables; do
  "$t" -P INPUT ACCEPT; "$t" -P OUTPUT ACCEPT; "$t" -P FORWARD ACCEPT
  "$t" -F; "$t" -X
done
ipset destroy "$SET4" 2>/dev/null || true
ipset destroy "$SET6" 2>/dev/null || true
ipset create "$SET4" hash:net family inet
ipset create "$SET6" hash:net family inet6

# 2. Fill the sets from the allowlist, while the network is still open.
#    No user or agent process exists yet.
while IFS= read -r line || [ -n "$line" ]; do
  entry=$(printf '%s' "${line%%#*}" | tr -d '[:space:]')
  [ -z "$entry" ] && continue
  case "$entry" in
    @github-meta)
      if meta=$(curl -fsS --max-time 15 https://api.github.com/meta); then
        ranges=$(printf '%s' "$meta" | node -e '
          let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
            const m = JSON.parse(s);
            const all = [...(m.web || []), ...(m.api || []), ...(m.git || [])];
            console.log([...new Set(all)].join("\n"));
          });')
        [ -n "$ranges" ] || die "GitHub meta returned no ranges"
        while IFS= read -r cidr; do add_addr "$cidr"; done <<< "$ranges"
        log "added $(wc -l <<< "$ranges" | tr -d ' ') GitHub ranges"
      else
        log "WARNING: could not fetch api.github.com/meta; using DNS for GitHub hosts only"
      fi
      ;;
    */*|*:*|[0-9]*.[0-9]*.[0-9]*.[0-9]*)
      add_addr "$entry"
      ;;
    *)
      # getent uses the container's resolver. ahostsv6 can return v4-mapped
      # addresses (::ffff:a.b.c.d); those are skipped.
      addrs=$( { getent ahostsv4 "$entry" || true; getent ahostsv6 "$entry" || true; } \
               | awk '{print $1}' | grep -v '^::ffff:' | sort -u)
      if [ -z "$addrs" ]; then
        log "WARNING: $entry did not resolve; skipped"
        continue
      fi
      while IFS= read -r a; do add_addr "$a"; done <<< "$addrs"
      ;;
  esac
done < "$ALLOWLIST"

# 3. Local networks: the compose network (Postgres, and the host browser's
#    traffic to published ports via the Docker gateway).
local4=$(ip -o -4 route show scope link | awk '{print $1}')
local6=$(ip -o -6 route show | awk '$1 !~ /^fe80|^ff00|^::1|^default/ {print $1}')
gw4=$(ip -o -4 route show default | awk '{print $3}')

# 4. Rules. Same shape for IPv4 and IPv6; default policy DROP everywhere.
for t in iptables ip6tables; do
  "$t" -A INPUT  -i lo -j ACCEPT
  "$t" -A OUTPUT -o lo -j ACCEPT
  "$t" -A INPUT  -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
  "$t" -A OUTPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
  # DNS. Docker's resolver forwards upstream from inside this network
  # namespace, so its queries pass through OUTPUT too.
  "$t" -A OUTPUT -p udp --dport 53 -j ACCEPT
  "$t" -A OUTPUT -p tcp --dport 53 -j ACCEPT
done

# The Docker gateway is the Colima VM itself: no new connections to it.
[ -n "$gw4" ] && iptables -A OUTPUT -d "$gw4" -j REJECT --reject-with icmp-admin-prohibited
for net in $local4; do
  iptables -A INPUT  -s "$net" -j ACCEPT
  iptables -A OUTPUT -d "$net" -j ACCEPT
done
for net in $local6; do
  ip6tables -A INPUT  -s "$net" -j ACCEPT
  ip6tables -A OUTPUT -d "$net" -j ACCEPT
done

# IPv6 needs neighbour discovery and ICMPv6 errors to work at all.
for type in 133 134 135 136 137; do
  ip6tables -A INPUT  -p ipv6-icmp --icmpv6-type "$type" -j ACCEPT
  ip6tables -A OUTPUT -p ipv6-icmp --icmpv6-type "$type" -j ACCEPT
done
for type in 1 2 3 4; do
  ip6tables -A INPUT -p ipv6-icmp --icmpv6-type "$type" -j ACCEPT
done

iptables  -A OUTPUT -m set --match-set "$SET4" dst -j ACCEPT
ip6tables -A OUTPUT -m set --match-set "$SET6" dst -j ACCEPT

# Reject (not drop) the rest, so blocked requests fail at once (AC-4.5).
iptables  -A OUTPUT -j REJECT --reject-with icmp-admin-prohibited
ip6tables -A OUTPUT -j REJECT --reject-with icmp6-adm-prohibited

for t in iptables ip6tables; do
  "$t" -P INPUT DROP; "$t" -P OUTPUT DROP; "$t" -P FORWARD DROP
done

# 5. Prove it before anyone uses the container (AC-4.7).
for t in iptables ip6tables; do
  "$t" -S OUTPUT | grep -qx -- '-P OUTPUT DROP' || die "$t OUTPUT policy is not DROP"
done
if grep -qx "$BLOCKED_PROBE" <(sed 's/#.*//; s/[[:space:]]//g' "$ALLOWLIST"); then
  log "skipping blocked-host probe: $BLOCKED_PROBE is in the allowlist"
elif curl -fs --max-time 5 -o /dev/null "https://$BLOCKED_PROBE"; then
  die "$BLOCKED_PROBE is reachable; firewall is not effective"
fi
if ! curl -fsS --max-time 10 -o /dev/null https://api.github.com/zen; then
  log "WARNING: api.github.com is not reachable (offline, or allowlist too narrow)"
fi

log "applied: $BLOCKED_PROBE blocked; $(ipset list "$SET4" | grep -c '^[0-9]') IPv4 and $(ipset list "$SET6" | grep -c '^[0-9a-f]*:') IPv6 entries allowed"
