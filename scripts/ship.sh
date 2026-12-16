#!/usr/bin/env bash
set -euo pipefail

usage='usage: pnpm ship <branch> "<commit message>" <paths...>'
branch="${1:?$usage}"
message="${2:?$usage}"
shift 2
[ $# -gt 0 ] || { echo "$usage" >&2; exit 1; }

git push -u origin "$branch"
gh pr create --fill

# A new PR can take a few seconds to register its checks
sleep 10
gh pr checks --watch --fail-fast
sleep 30
gh pr merge --squash --delete-branch

git switch main
git pull