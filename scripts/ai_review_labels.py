"""
The AI review's findings, labelled held or not (dev-only).

Each round of a PR's review is a version of its one review comment: the
numbered findings, under "Reviewed <sha> with". The author answers a
round with a reply comment (`<!-- ai-review:reply -->`) whose "Held:" and
"Didn't hold:" lines give that round's numbers. This pairs each reply
with the latest round posted before it and writes every finding, its
label and its round to scripts/ai_review_labels.json: the ground truth
scripts/ai_review_grade.py grades a replayed review against.

Why a finding didn't hold (its `cause`) is graded by hand in the file; a
rebuild keeps it. Run from the repo root with `gh` signed in:
  python scripts/ai_review_labels.py --since 145
  python scripts/ai_review_labels.py 152 154
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from ai_review_findings import REPLY_AUTHORS, REPLY_MARKER  # noqa: E402
from ai_review_stats import parse_reply  # noqa: E402

LABELS = Path(__file__).resolve().parent / "ai_review_labels.json"
REVIEW_MARKER = "<!-- ai-review:deepseek -->"

_REVIEWED = re.compile(r"Reviewed ([0-9a-f]{7,40}) with")
# One finding as ai_review_findings.render_findings writes it.
_FINDING = re.compile(
    r"^\s*(\d+)\.\s+\*\*(high|medium|low)\*\*\s+·\s+`([^`]+)`\s+—\s+(.*?)\s+Fails when:\s+(.*?)"
    r"(?:\s+\*\(raised by (\d+) passes\)\*)?\s*$",
    re.M,
)
_QUERY = """query($n:Int!){repository(owner:"%s",name:"%s"){pullRequest(number:$n){
  comments(first:100){nodes{body createdAt lastEditedAt authorAssociation
    userContentEdits(first:100){nodes{diff editedAt}}}}}}}"""


def _place(where: str) -> tuple[str, int | None]:
    path, _, line = where.rpartition(":")
    return (path, int(line)) if path and line.isdigit() else (where, None)


def parse_round(text: str) -> dict | None:
    """One version of the review comment: its commit, whether it was a full
    review or a fix round, and its numbered findings. None when it reviewed
    nothing (a push of docs only)."""
    sha = _REVIEWED.search(text)
    if sha is None:
        return None
    findings = []
    for m in _FINDING.finditer(text):
        path, line = _place(m.group(3))
        findings.append({
            "number": int(m.group(1)), "severity": m.group(2), "path": path, "line": line,
            "defect": m.group(4).strip(), "failure": m.group(5).strip(), "passes": int(m.group(6) or 1),
        })
    kind = "fix" if "Review of the changes since" in text else "full"
    return {"sha": sha.group(1), "kind": kind, "findings": findings}


def label_rounds(pr: int, rounds: list[dict], replies: list[dict]) -> list[dict]:
    """Every finding of every round, labelled from the reply that answered
    its round: the latest reply after it, before the next round. ``rounds``
    and ``replies`` carry ``at`` (an ISO time) beside ``text`` or ``body``."""
    parsed = []
    seen: set[tuple[str, tuple[str, ...]]] = set()
    for r in sorted(rounds, key=lambda r: r["at"]):
        rnd = parse_round(r["text"])
        if not (rnd and rnd["findings"]):
            continue
        # The same round seen again in another version of the comment is one
        # round; a re-run on the same commit with other findings is its own.
        key = (rnd["sha"], tuple(f["defect"] for f in rnd["findings"]))
        if key not in seen:
            seen.add(key)
            parsed.append({**rnd, "at": r["at"]})
    labels: dict[tuple[int, int], bool] = {}
    for reply in sorted(replies, key=lambda r: r["at"]):
        answered = [i for i, p in enumerate(parsed) if p["at"] < reply["at"]]
        if not answered:
            continue
        held, not_held = parse_reply(reply["body"])
        labels.update({(answered[-1], n): True for n in held})
        labels.update({(answered[-1], n): False for n in not_held})
    return [
        {"pr": pr, "sha": p["sha"], "kind": p["kind"], **f, "held": labels.get((i, f["number"]))}
        for i, p in enumerate(parsed)
        for f in p["findings"]
    ]


def keep_causes(found: list[dict], previous: list[dict]) -> list[dict]:
    """The rebuilt findings with the causes graded by hand in the old file:
    the same finding (its words too), not just the same number."""
    causes = {(p["pr"], p["sha"], p["number"], p.get("defect")): p.get("cause") for p in previous}
    return [{**f, "cause": causes.get((f["pr"], f["sha"], f["number"], f["defect"]))} for f in found]


def _gh(*args: str) -> str:
    return subprocess.run(["gh", *args], check=True, capture_output=True, text=True, encoding="utf-8").stdout


def fetch(pr: int, repo: str) -> list[dict]:
    owner, name = repo.split("/")
    data = json.loads(_gh("api", "graphql", "-f", f"query={_QUERY % (owner, name)}", "-F", f"n={pr}"))
    comments = data["data"]["repository"]["pullRequest"]["comments"]["nodes"]
    review = next((c for c in comments if REVIEW_MARKER in (c["body"] or "")), None)
    if review is None:
        return []
    versions = [{"at": e["editedAt"], "text": e["diff"] or ""} for e in review["userContentEdits"]["nodes"]]
    versions.append({"at": review["lastEditedAt"] or review["createdAt"], "text": review["body"]})
    replies = [
        {"at": c["createdAt"], "body": c["body"]}
        for c in comments
        if REPLY_MARKER in (c["body"] or "") and c["authorAssociation"] in REPLY_AUTHORS
    ]
    return label_rounds(pr, versions, replies)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("numbers", type=int, nargs="*")
    parser.add_argument("--since", type=int, help="every merged PR after this one")
    parser.add_argument("--repo", default="xuanbai01/Market-Analysis-Agent")
    args = parser.parse_args()
    numbers = set(args.numbers)
    if args.since is not None:
        merged = json.loads(_gh("pr", "list", "--repo", args.repo, "--state", "merged", "--limit", "200",
                                "--json", "number"))
        numbers |= {p["number"] for p in merged if p["number"] > args.since}
    previous = json.loads(LABELS.read_text(encoding="utf-8")) if LABELS.exists() else []
    found = [f for n in sorted(numbers) for f in fetch(n, args.repo)]
    others = [p for p in previous if p["pr"] not in numbers]
    out = sorted(others + keep_causes(found, previous), key=lambda f: (f["pr"], f["sha"], f["number"]))
    LABELS.write_text(json.dumps(out, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    for n in sorted(numbers):
        mine = [f for f in out if f["pr"] == n]
        held = sum(f["held"] is True for f in mine)
        not_held = sum(f["held"] is False for f in mine)
        print(f"#{n}: {len(mine)} findings, {held} held, {not_held} didn't, {len(mine) - held - not_held} unanswered")
    return 0


if __name__ == "__main__":
    sys.exit(main())
