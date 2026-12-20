"""
Grade a replayed AI review against the labelled findings (dev-only).

scripts/ai_review_eval.py replays past PRs at their first reviewed commit
and writes each run's findings; scripts/ai_review_labels.json holds what
the real reviews raised there, labelled held or not from the author's
replies. A replayed finding takes the label of the labelled finding it
matches: the same file, a line within LINE_WINDOW (a replay cites other
lines for the same code), and at least MIN_OVERLAP of their words in
common, with a little more when both name the same function or variable,
one to one, best match first. What matches nothing is new, and is graded
by hand against the code.

For each run it reports how many of the real findings came back, how
many known misses came back, how many are new, and the share of the
graded ones that held. It lists each real finding a run matched beside
its label: wording alone can pair two findings about one file (a few did
at scores of 0.2 to 0.3 on the baseline), so those are confirmed by hand. Run from the repo root:
  python scripts/ai_review_grade.py review-eval.json
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

LABELS = Path(__file__).resolve().parent / "ai_review_labels.json"
LINE_WINDOW = 40
MIN_OVERLAP = 0.2
# A shared code name counts only once the wording already overlaps: two
# different bugs in one function share its name and little else.
NAME_BONUS = 0.1
NAME_FLOOR = 0.1

_WORD = re.compile(r"[a-z][a-z0-9_]{2,}")
# A code name: in backticks, or snake_case or camelCase.
_NAME = re.compile(r"`([^`]+)`|\b([a-z0-9]+_[a-z0-9_]+|[a-z]+[A-Z][A-Za-z0-9]*)\b")
_STOP = frozenset(
    "the and for are was not but its has can any that this with when from which then than their there only into "
    "does have been would could because also each every what where while still just more most some such them they "
    "will your you one two".split()
)


def words(text: str) -> set[str]:
    return {w for w in _WORD.findall(text.lower()) if w not in _STOP}


def names(text: str) -> set[str]:
    found: set[str] = set()
    for quoted, bare in _NAME.findall(text):
        found |= set(re.findall(r"[A-Za-z_][A-Za-z0-9_]{2,}", quoted)) if quoted else {bare}
    return found


def score(found: dict, label: dict) -> float | None:
    """How alike two findings read, from 0 to 1; None when they can't be
    the same finding (another file, or lines too far apart)."""
    if found["path"] != label["path"]:
        return None
    if found.get("line") is not None and label.get("line") is not None and abs(found["line"] - label["line"]) > LINE_WINDOW:
        return None
    text_a = f"{found['defect']} {found.get('failure', '')}"
    text_b = f"{label['defect']} {label.get('failure', '')}"
    names_a, names_b = names(text_a), names(text_b)
    # The wording apart from code names: a shared name is the bonus, not the overlap.
    code = {n.lower() for n in names_a | names_b}
    a, b = words(text_a) - code, words(text_b) - code
    overlap = len(a & b) / len(a | b) if a | b else 0.0
    if overlap >= NAME_FLOOR and names_a & names_b:
        overlap += NAME_BONUS
    return overlap


def match(found: list[dict], labels: list[dict]) -> list[tuple[dict, dict | None]]:
    """Each replayed finding with the labelled finding it matches, or None:
    one to one, the best-matching pair first."""
    scored = sorted(
        ((s, i, j) for i, f in enumerate(found) for j, lab in enumerate(labels)
         if (s := score(f, lab)) is not None and s >= MIN_OVERLAP),
        reverse=True,
    )
    pairs: dict[int, int] = {}
    taken: set[int] = set()
    for _, i, j in scored:
        if i not in pairs and j not in taken:
            pairs[i] = j
            taken.add(j)
    return [(f, labels[pairs[i]] if i in pairs else None) for i, f in enumerate(found)]


def _labels_for(pr: str, case: dict, labels: list[dict]) -> list[dict]:
    """The findings the real review raised at the commit the replay reviewed."""
    return [lab for lab in labels if str(lab["pr"]) == pr and case["head"].startswith(lab["sha"])]


def summarize(results: dict, labels: list[dict]) -> dict[str, dict]:
    summary: dict[str, dict] = {}
    for pr, result in results.items():
        mine = _labels_for(pr, result["case"], labels)
        real = [lab for lab in mine if lab["held"] is True]
        for name, run in result["runs"].items():
            if "structured" not in run:
                continue  # an old run's text only: not graded
            row = summary.setdefault(name, {"findings": 0, "held": 0, "not_held": 0, "new": 0, "real_found": 0, "real_total": 0})
            pairs = match(run["structured"], mine)
            row["findings"] += len(pairs)
            row["held"] += sum(1 for _, lab in pairs if lab and lab["held"] is True)
            row["not_held"] += sum(1 for _, lab in pairs if lab and lab["held"] is False)
            row["new"] += sum(1 for _, lab in pairs if lab is None)
            row["real_found"] += len({id(lab) for _, lab in pairs if lab and lab["held"] is True})
            row["real_total"] += len(real)
    return summary


def new_findings(results: dict, labels: list[dict]) -> dict[str, list[tuple[str, dict]]]:
    """Per run, the replayed findings that match nothing labelled: graded by hand."""
    out: dict[str, list[tuple[str, dict]]] = {}
    for pr, result in results.items():
        mine = _labels_for(pr, result["case"], labels)
        for name, run in result["runs"].items():
            if "structured" in run:
                out.setdefault(name, []).extend((pr, f) for f, lab in match(run["structured"], mine) if lab is None)
    return out


def real_matches(results: dict, labels: list[dict]) -> dict[str, list[tuple[str, dict, dict, float]]]:
    """Per run, each real finding it matched: (PR, the label, the replayed
    finding, the score). Wording alone can pair two findings about one file,
    so these, the matches that count, are confirmed by hand."""
    out: dict[str, list[tuple[str, dict, dict, float]]] = {}
    for pr, result in results.items():
        mine = _labels_for(pr, result["case"], labels)
        for name, run in result["runs"].items():
            if "structured" not in run:
                continue
            for f, lab in match(run["structured"], mine):
                if lab and lab["held"] is True:
                    out.setdefault(name, []).append((pr, lab, f, score(f, lab) or 0.0))
    return out


def table(summary: dict[str, dict]) -> str:
    lines = ["| Run | findings | real ones found | known misses | new (grade by hand) | held, of those graded |",
             "|---|---|---|---|---|---|"]
    for name in sorted(summary):
        r = summary[name]
        graded = r["held"] + r["not_held"]
        share = f"{r['held'] / graded:.0%}" if graded else "–"
        lines.append(f"| {name} | {r['findings']} | {r['real_found']} of {r['real_total']} | {r['not_held']} | {r['new']} | {share} |")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("results", nargs="+", help="review-eval.json files from scripts/ai_review_eval.py")
    parser.add_argument("--labels", default=str(LABELS))
    args = parser.parse_args()
    labels = json.loads(Path(args.labels).read_text(encoding="utf-8"))
    results: dict = {}
    for index, path in enumerate(args.results, start=1):
        for pr, result in json.loads(Path(path).read_text(encoding="utf-8")).items():
            runs = results.setdefault(pr, {"case": result["case"], "runs": {}})["runs"]
            for name, run in result["runs"].items():
                # Runs from several files keep apart: "D (file 2)".
                runs[name if len(args.results) == 1 else f"{name} (file {index})"] = run
    print(table(summarize(results, labels)))
    for name, found in sorted(real_matches(results, labels).items()):
        print(f"\nReal findings {name} matched (confirm each by hand):")
        for pr, lab, f, s in found:
            print(f"- #{pr} #{lab['number']} ({s:.2f})\n  labelled: {lab['defect']}\n  replayed: {f['defect']}")
    for name, found in sorted(new_findings(results, labels).items()):
        print(f"\nNew in {name} (grade by hand):")
        for pr, f in found:
            print(f"- #{pr} {f['severity']} · {f['path']}:{f['line']} — {f['defect']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
