"""
Grading a replayed AI review against the labelled findings
(scripts/ai_review_grade.py): a replayed finding takes the label of the
labelled one it matches (same file, a nearby line, words in common), one
to one; what matches nothing is new and graded by hand.
"""
import importlib.util
import sys
from pathlib import Path

_SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(_SCRIPTS))
_spec = importlib.util.spec_from_file_location("ai_review_grade", _SCRIPTS / "ai_review_grade.py")
grade = importlib.util.module_from_spec(_spec)
sys.modules["ai_review_grade"] = grade
_spec.loader.exec_module(grade)


def labelled(number, path, line, defect, held, pr=156, sha="6099de7"):
    return {"pr": pr, "sha": sha, "kind": "full", "number": number, "severity": "medium", "path": path, "line": line,
            "defect": defect, "failure": "", "held": held, "cause": None if held else "misread"}


def replayed(path, line, defect, severity="medium"):
    return {"severity": severity, "path": path, "line": line, "defect": defect, "failure": "", "passes": 1}


LABELS = [
    labelled(1, "src/stats.ts", 30, "The drawdown overwrites the peak date on a tie in the running total.", False),
    labelled(2, "src/Scorecard.tsx", 55, "The break-even label is clamped away from its mark near an end.", True),
    labelled(3, "src/text.ts", 143, "The gap in points comes from separately rounded percentages.", False),
    labelled(1, "src/other.ts", 10, "Another PR's finding.", True, pr=157, sha="0968ec6"),
]


def test_a_finding_matches_on_the_same_file_a_nearby_line_and_shared_words():
    assert grade.score(replayed("src/stats.ts", 34, "On a tie the drawdown peak date is overwritten."), LABELS[0]) > grade.MIN_OVERLAP
    assert grade.score(replayed("src/other.ts", 30, "The drawdown overwrites the peak date on a tie."), LABELS[0]) is None
    assert grade.score(replayed("src/stats.ts", 90, "The drawdown overwrites the peak date on a tie."), LABELS[0]) is None
    assert grade.score(replayed("src/stats.ts", 31, "A label renders in the wrong colour."), LABELS[0]) < grade.MIN_OVERLAP


def test_the_same_finding_reworded_at_another_line_still_matches():
    # A replay cites other lines for the same code, and rewords it around the same names (#148's subset check).
    label = labelled(3, "tests/test_dockerfile_deps.py", 63,
                     "`test_the_export_pins_the_locks_versions` only checks `requirements <= lock`, so a missing package passes.", True)
    again = replayed("tests/test_dockerfile_deps.py", 95,
                     "`test_the_export_pins_the_locks_versions` checks only that each requirement is in the lock, not the reverse.")
    assert grade.score(again, label) >= grade.MIN_OVERLAP


def test_another_bug_in_the_same_function_doesnt_match():
    label = labelled(1, "src/text.ts", 243, "`feesSentence` says every position is in one band's size when only one band has positions.", True)
    other = replayed("src/text.ts", 238, "`feesSentence` rounds the share to one decimal, so 0.04% reads as 0.0%.")
    assert grade.score(other, label) < grade.MIN_OVERLAP


def test_each_labelled_finding_is_matched_once_best_first():
    found = [
        replayed("src/Scorecard.tsx", 56, "The break-even label drifts from its mark near the end, clamped."),
        replayed("src/Scorecard.tsx", 54, "The break-even label is clamped away from its mark near an end."),
    ]
    pairs = grade.match(found, LABELS[:3])
    assert [(f["line"], m and m["number"]) for f, m in pairs] == [(56, None), (54, 2)]


def test_a_run_is_counted_against_the_labels_of_its_pr_and_first_commit():
    results = {
        "156": {
            "case": {"head": "6099de71822354574e2e5e532f007f2a71b52df0"},
            "runs": {
                "D": {"structured": [
                    replayed("src/Scorecard.tsx", 55, "The break-even label is clamped away from its mark near an end."),
                    replayed("src/stats.ts", 30, "The drawdown overwrites the peak date on a tie in the running total."),
                    replayed("src/new.ts", 5, "Something no one raised before."),
                ]},
                "A": {"findings": ["text only, not graded"]},
            },
        },
    }
    summary = grade.summarize(results, LABELS)
    assert summary["D"] == {"findings": 3, "held": 1, "not_held": 1, "new": 1, "real_found": 1, "real_total": 1}
    assert "A" not in summary
    assert [(n, f["path"]) for n, f in grade.new_findings(results, LABELS)["D"]] == [("156", "src/new.ts")]


def test_the_real_findings_a_run_matched_are_listed_for_a_check_by_hand():
    # Wording alone can pair two findings about one file: the matches that count get confirmed.
    results = {"156": {"case": {"head": "6099de7" + "0" * 33}, "runs": {"D": {"structured": [
        replayed("src/Scorecard.tsx", 55, "The break-even label is clamped away from its mark near an end."),
        replayed("src/stats.ts", 30, "The drawdown overwrites the peak date on a tie in the running total."),
    ]}}}}
    listed = grade.real_matches(results, LABELS)["D"]
    assert [(pr, lab["number"]) for pr, lab, _, _ in listed] == [("156", 2)]
    pr, lab, found, s = listed[0]
    assert found["line"] == 55 and s >= grade.MIN_OVERLAP


def test_the_report_puts_runs_side_by_side():
    summary = {"D": {"findings": 10, "held": 2, "not_held": 6, "new": 2, "real_found": 2, "real_total": 3},
               "D2": {"findings": 8, "held": 3, "not_held": 3, "new": 2, "real_found": 3, "real_total": 3}}
    table = grade.table(summary)
    assert "| D | 10 | 2 of 3 | 6 | 2 | 25% |" in table  # 2 held of the 8 graded
    assert "| D2 | 8 | 3 of 3 | 3 | 2 | 50% |" in table
