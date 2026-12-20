# Workflow and Task Management

## Workflow Orchestration

### 1. Plan Node Default

- Enter plan mode for ANY non-trivial task (3+ steps or architectural decisions).
- If something goes sideways, STOP and re-plan immediately. Do not keep pushing.
- Use plan mode for verification steps, not just building.
- Write detailed specs upfront to reduce ambiguity.

### 2. Subagent Strategy

- Use subagents liberally to keep the main context window clean.
- Offload research, exploration, and parallel analysis to subagents.
- For complex problems, throw more compute at it via subagents.
- One task per subagent for focused execution.

### 3. Self-Improvement Loop

- After ANY correction, update `tasks/lessons.md` with the pattern.
- Write rules for yourself that prevent the same mistake.
- Ruthlessly iterate on these lessons until mistake rate drops.
- Review lessons at session start for any relevant project.

### 4. Verification Before Done

- Never mark a task complete without proving it works.
- Diff behavior between `main` and your changes when relevant.
- Ask yourself: "Would a staff engineer approve this?"
- Run tests, check logs, demonstrate correctness.
- Run `/pre-pr-check` over your diff before opening a PR: it checks for the defect kinds the AI review in CI kept finding.

### 5. Demand Elegance (Balanced)

- For non-trivial changes: pause and ask "is there a more elegant way?"
- If a fix feels hacky: "knowing everything I know now, implement the elegant solution."
- Skip this for simple, obvious fixes. Do not over-engineer.
- Challenge your own work before presenting it.

### 6. Autonomous Bug Fixing

- When given a bug report: just fix it. Do not ask for hand-holding.
- Point at logs, errors, failing tests, then resolve them.
- Zero context switching required from the user.
- Go fix failing CI tests without being told how.

### 7. End-to-End Verification

- After every feature that touches a user flow, walk the full flow from a fresh account.
- Do not rely on unit tests alone. They will not catch missing navigation, broken redirects, or role-gating bugs.
- If the project has a deployed staging environment, dogfood there continuously.

### 8. The AI review loop

DeepSeek reviews each PR in CI (`.github/workflows/ai-review.yml`).

- **Full review:** when the PR opens, it reviews the whole PR in parts.
- **Fix rounds:** each later push gets a review of only what changed, with the earlier findings and your replies in view.
- **Reply once per round:** post one PR comment starting with `<!-- ai-review:reply -->`. List what you fixed, and what you didn't with the reason. The review reads these, so a finding that didn't hold isn't raised again.
  - The reply also carries two lines that `scripts/ai_review_stats.py` counts: `Held: 2, 14` and `Didn't hold: 1, 3-5`. Use the review's numbers; lows are numbered on from the others. Leave lows you didn't check out of both lines.
- **When to merge:** fix the full review's real findings and reply. Merge once the latest fix-round review raises nothing real at medium or high. Lows go to `tasks/todo.md`, not another round.
- **A second full review:** if the first one found two or more real problems at medium or high, add the `ai-review-full` label once the fixes are in. Each full review is a fresh sample, and one that finds at most one real problem is the sign to stop. Do the same after a big rework. To run it again, remove the label and add it back.
- **Expect noise:** about one finding in six holds (13 of 81 on #146–#158), and the same diff gets different findings on each run. Restricting the review, giving it more context, capping its findings and running fewer passes were each measured, and none improved the ratio (tasks/todo.md, 2026-12-20). Check each finding against the code at the line before fixing or dismissing it.
- **Smaller PRs:** a feature with a backend and a page goes as two PRs (backend first). Each review then reads less, and CI finishes sooner.
- **A bug the review missed:** when a bug turns up after merge in code a PR added, its changelog line says `missed by #NNN's review`. You might find it, or the owner, a later PR or production.
- **Keep measuring:** after about five feature PRs, run `python scripts/ai_review_stats.py --since 135`. It shows each PR's reviews, tokens, what held and what was missed later, beside the old review on #128–#131.
  - **Compare tokens and real problems found per PR.** The share that held doesn't compare: the old review's comes from the changelog's lists, and the new review raises more on purpose.
  - **Rethink the passes or lenses** if:
    - fewer than one finding in five holds;
    - a missed bug is of a kind a lens should catch;
    - fix rounds go past three;
    - tokens per PR creep up.
  - **To measure a change to the reviewer,** replay past PRs and grade the replay against the labelled findings:
    - `gh workflow run live-eval.yml --ref <branch> -f suite=review -f prs="146 148 149 150 151 152 153 154 155 156 157 158" -f configs=D -f repeat=2`;
    - download its `review-eval` artifact;
    - `python scripts/ai_review_grade.py review-eval.json`. It reports the real findings that came back, the known misses, the new findings to grade by hand, and the share that held.
    - **Confirm the real-finding matches by hand:** the grader lists them, and wording alone can pair two findings about one file.
    - **Compare averages, never single runs:** three identical runs of today's review re-found 8, 2 and 2 of the same 13 real findings (`scripts/ai_review_replays/` holds that baseline).
  - **The labels** are in `scripts/ai_review_labels.json`, built from the replies by `python scripts/ai_review_labels.py --since 145`, with each miss's cause graded by hand. Rebuilding keeps the causes, so keep replying with the `Held:`/`Didn't hold:` lines.

## Task Management

1. **Plan First:** Write plan to `tasks/todo.md` with checkable items.
2. **Verify Plan:** Check in before starting implementation.
3. **Track Progress:** Mark items complete as you go.
4. **Explain Changes:** High-level summary at each step.
5. **Document Results:** Add review section to `tasks/todo.md`.
6. **Capture Lessons:** Update `tasks/lessons.md` after corrections.

## Core Principles

- **Simplicity First:** Make every change as simple as possible. Minimal impact on surrounding code.
- **No Laziness:** Find root causes. No temporary fixes. Senior developer standards.
- **Minimal Impact:** Changes should only touch what is necessary. Avoid introducing bugs in unrelated areas.

## Context Management Strategy

- Run `/compact` after completing each discrete feature to keep context focused.
- Run `/clear` when switching between frontend and backend work to avoid cross-context bleed.
- Use `--continue` to resume interrupted sessions without losing progress.
- Keep `tasks/todo.md` updated so session state can be reconstructed after a `/clear`.
