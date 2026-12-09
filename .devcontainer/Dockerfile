# Dev container for agent work (AC section 4).
# Build context is .devcontainer/ only, so builds stay fast and small without
# needing BuildKit (Colima ships without it).

# Versions. Keep in step with the repo; .devcontainer/check.sh fails on drift.
ARG NODE_VERSION=26.14.0
FROM node:${NODE_VERSION}-trixie-slim
# = packageManager in package.json
ARG PNPM_VERSION=12.26.0
# Pinned Claude Code (AC-4.13). Change only through a deliberate PR.
ARG CLAUDE_CODE_VERSION=2.1.332

# Minimal tools: firewall (iptables, ipset, iproute2), git, curl, ssh-add for
# the AC-4.11 check. No sudo is installed (AC-4.9).
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl git iproute2 ipset iptables openssh-client \
 && rm -rf /var/lib/apt/lists/*

# Node 25+ no longer bundles corepack, so pnpm is installed directly.
RUN npm install -g --no-fund --no-audit \
      --allow-scripts=@anthropic-ai/claude-code,pnpm \
      "pnpm@${PNPM_VERSION}" "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" \
 && npm cache clean --force 2>/dev/null \
 && claude --version && pnpm --version

# Firewall script and allowlist are baked into the image, owned by root, so the
# agent can't change what gets applied. Editing the allowlist needs a rebuild (AC-4.8).
COPY init-firewall.sh firewall-entrypoint.sh /usr/local/sbin/
COPY allowlist.txt /etc/firewall/allowlist.txt
RUN chmod 0755 /usr/local/sbin/init-firewall.sh /usr/local/sbin/firewall-entrypoint.sh \
 && chmod 0644 /etc/firewall/allowlist.txt

# Mount points for container-only volumes. Docker copies this ownership into
# a new named volume, so the agent user can write to them.
RUN mkdir -p /workspace/node_modules /workspace/.next /home/node/.claude \
 && chown -R node:node /workspace /home/node/.claude

ENV NEXT_TELEMETRY_DISABLED=1 \
    # Claude Code: pinned version, so no auto-updates; no telemetry or error reporting.
    DISABLE_AUTOUPDATER=1 \
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 \
    CLAUDE_CONFIG_DIR=/home/node/.claude \
    # Ignore /etc/gitconfig, where VS Code writes its forwarded credential helper (AC-4.11).
    GIT_CONFIG_NOSYSTEM=1 \
    # The bind mount is owned by root; trust it without writing a config file.
    GIT_CONFIG_COUNT=1 \
    GIT_CONFIG_KEY_0=safe.directory \
    GIT_CONFIG_VALUE_0=/workspace

WORKDIR /workspace

# The agent user. `docker exec` defaults to it too (AC-4.9). The firewall
# sidecar overrides this with `user: root` in compose.yml.
USER node
CMD ["sleep", "infinity"]
