#!/usr/bin/env bash
# Commit the collected files and push them, retried: save.sh "message" path…
set -euo pipefail
msg="$1"; shift
git config user.name "Claude"; git config user.email "noreply@anthropic.com"
git add -A -- "$@"
git diff --cached --quiet && { echo "Nothing new."; exit 0; }
git commit -q -m "$msg"
for n in 1 2 3; do
  git pull -q --rebase origin main && git push -q origin HEAD:main && exit 0
  sleep $((n * 30))
done
exit 1
