#!/bin/sh
SCRIPT="$1"
for candidate in \
  "$(command -v node 2>/dev/null)" \
  /opt/homebrew/bin/node \
  /usr/local/bin/node \
  "$HOME/.volta/bin/node" \
  "$HOME/.asdf/shims/node"
do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then
    exec "$candidate" "$SCRIPT"
  fi
done

if [ -d "$HOME/.nvm/versions/node" ]; then
  NVM_NODE="$(ls -d "$HOME"/.nvm/versions/node/*/bin/node 2>/dev/null | sort -V | tail -n 1)"
  if [ -n "$NVM_NODE" ] && [ -x "$NVM_NODE" ]; then
    exec "$NVM_NODE" "$SCRIPT"
  fi
fi

# Fallback: fail open with valid empty hook response
printf '{}\n'
exit 0
