#!/bin/sh
# Removes host credentials that VS Code Dev Containers forwards on attach
# (AC-4.11). Runs as `node` from postAttachCommand. Not needed for
# `docker exec`, which forwards nothing.
#
# - /etc/gitconfig (where VS Code puts its credential helper) is already
#   ignored: the image sets GIT_CONFIG_NOSYSTEM=1.
# - The host ~/.gitconfig copy may carry a credential helper: remove it.
# - The forwarded SSH agent socket: delete it, so nothing can find and use it.
git config --global --unset-all credential.helper 'vscode|remote-containers|osxkeychain' 2>/dev/null || true
rm -f /tmp/vscode-ssh-auth-*.sock 2>/dev/null || true
exit 0
