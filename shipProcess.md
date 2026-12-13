pnpm format && pnpm check
git switch -c hooks
git add .claude eslint.config.js package.json pnpm-lock.yaml
git commit -m "chore: add Claude Code hooks"
git push -u origin hooks && gh pr create --fill
gh pr checks --watch && gh pr merge --squash --delete-branch
git switch main && git pull
