#!/bin/sh
# Entrypoint of the `firewall` sidecar (AC-4.2, AC-4.7).
# The sidecar owns the network namespace that the `app` container joins.
# It applies the firewall, marks itself healthy, then idles as `nobody`.
# Compose starts `app` only once this is healthy, so no user or agent
# process ever runs with the network open. If the firewall fails, this exits,
# the health check never passes, and `app` does not start.
set -eu

READY=/tmp/firewall-ready
rm -f "$READY"

if ! /usr/local/sbin/init-firewall.sh; then
  echo "firewall: failed to apply; refusing to start" >&2
  exit 1
fi

touch "$READY"
exec setpriv --reuid=nobody --regid=nogroup --clear-groups \
  --inh-caps=-all --bounding-set=-all -- sleep infinity
