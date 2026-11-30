# Contributing

Read [AGENTS.md](AGENTS.md), then follow [the team workflow](assets/docs/workflows/TEAM-WORKFLOW.md). Begin with an authorized issue and a small `codex/` branch. Preserve source provenance and other contributors' work.

Claim the issue before editing: check existing ownership, assign the agreed owner, apply `status:in-progress`, set project In progress and record your task/branch and scope. Re-read to detect competing claims. Follow [issue coordination](assets/docs/workflows/ISSUE-COORDINATION.md) for review, blockers, handoff and release; update the live status when the task ends.

```sh
make setup
```

Use the [commit/push/merge testing strategy](assets/docs/workflows/LOCAL-VERIFICATION-PLAYBOOK.md#commit-push-and-merge-testing-strategy): establish a focused behavioral baseline, run affected checks while editing, and finish documentation and source review before committing. Run the complete `make verify` on the final clean commit intended for push. The installed pre-push hook reuses its intact exact-revision/runtime/artifact receipt; missing or changed proof runs the full gate. Keep focused output separate from acceptance evidence. Review and handoff inspect original proof rather than automatically rerunning. All tests run locally; GitHub Actions only deploys to Azure, with no PR/main test or proof-promotion job. Use the PR template to record evidence and review. Recheck head/base and actual protections; integrate and verify any changed combined source before merging. Merge with the expected head SHA, read back the resulting main tree/parents against the tested source, and record the merge SHA. The owner has provided standing authorization for this step; do not stop at a draft unless explicitly requested.

## Local delivery commands

A typical sequence for one issue. The rules behind each step live in [AGENTS.md](AGENTS.md), [the team workflow](assets/docs/workflows/TEAM-WORKFLOW.md) and [issue coordination](assets/docs/workflows/ISSUE-COORDINATION.md); this list does not change them. Claim the issue first, and coordinate the shared full gate with other worktrees before running it.

```sh
git fetch origin
git worktree add -b codex/<slug> ../<worktree-folder> origin/main
cd ../<worktree-folder> && make bootstrap
```

Commit, then run the complete gate on the final clean commit and push. The pre-push hook checks that commit's receipt; never use `--no-verify`.

```sh
make verify
git push -u origin codex/<slug>
gh pr create --base main --head codex/<slug> --fill
```

Merge only the head you verified and reviewed, then read back the merge commit's tree and parents ([merge and verify](assets/docs/workflows/TEAM-WORKFLOW.md#5-merge-to-main-and-verify)).

```sh
gh pr merge <number> --merge --match-head-commit <verified-sha>
```

After the main readback, clean up that PR's branch only when the worktree is clean and no claim still uses it:

```sh
git push origin --delete codex/<slug>
git worktree remove ../<worktree-folder>
git branch -D codex/<slug>
```

`git branch -D` is needed when the branch is not an ancestor of your local `main`; use it only after the checks in the team workflow.

See [verification and hook recovery](assets/docs/workflows/VERIFICATION.md) for prerequisites, failures and application tests. The initial local learning slice and separately accepted synthetic support slices are recorded project history; every new backlog implementation and all live commercial activity require explicit scope. The [adopted GOV-001 agreement](assets/docs/GOV-001-WORKING-AGREEMENT-ACCEPTANCE.md) maps these rules to operational evidence.
