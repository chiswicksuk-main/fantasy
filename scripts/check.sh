#!/bin/bash
# Checks for any change. Needs Node 22 or later, nothing to install.
cd "$(dirname "$0")/.." || exit 1
failed=()
node --test tests/*.test.mjs || failed+=("engine tests")
for f in app.js engine.js tools/*.mjs; do node --check "$f" || failed+=("syntax: $f"); done
for f in data/*.json; do
  node -e 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))' "$f" || failed+=("invalid JSON: $f")
done
if [ ${#failed[@]} -gt 0 ]; then printf 'FAILED: %s\n' "${failed[@]}"; exit 1; fi
echo "All checks passed"
