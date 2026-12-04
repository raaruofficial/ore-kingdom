#!/bin/sh
# Pre-push check (Phase 3, destroy list m-4): refuse to push a tree
# that stages a database, an env file, or a runtime data directory.
# Wire as .git/hooks/pre-push or run by hand before pushing.
set -eu
bad=$(git diff --cached --name-only --diff-filter=A | grep -E '\.(db|sqlite[0-9]*)$|(^|/)\.env($|\.)|(^|/)data/' || true)
if [ -n "$bad" ]; then
  echo "check-no-db: refusing — staged files that must never be committed:" >&2
  echo "$bad" >&2
  exit 1
fi
echo "check-no-db: clean"
