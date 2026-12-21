#!/bin/bash
# Runs when Claude tries to finish. If scripts/check.sh fails, Claude is sent back to fix it.
# Exit 0 = may stop. Exit 2 = go back. Any other code counts as a broken hook and lets Claude stop.

# Cloud sessions only: hooks run outside the sandbox on a personal machine
[ "$CLAUDE_CODE_REMOTE" = "true" ] || exit 0
cd "$CLAUDE_PROJECT_DIR" || exit 2

# Nothing changed in this session (a question, a read-only task): nothing to check
base=$(git merge-base HEAD origin/HEAD 2>/dev/null)
if [ -n "$base" ] && [ -z "$(git status --porcelain)" ] && [ "$(git rev-parse HEAD)" = "$base" ]; then
  exit 0
fi

state="/tmp/check-$(basename "$CLAUDE_PROJECT_DIR")"
if bash scripts/check.sh > "$state.log" 2>&1 < /dev/null; then
  rm -f "$state.tries"; exit 0
fi

# Give up after three tries, so a check that cannot pass here never traps the session
echo try >> "$state.tries"
if [ "$(wc -l < "$state.tries")" -gt 3 ]; then
  rm -f "$state.tries"
  echo '{"systemMessage": "scripts/check.sh is still failing after three tries. Do not merge until it passes."}'
  exit 0
fi

echo "scripts/check.sh failed:" >&2
tail -n 80 "$state.log" | tail -c 8000 >&2
echo "If a check is wrong or you can't reach something, don't work around it. Say what's blocking you." >&2
echo "Checks failed"
exit 2
