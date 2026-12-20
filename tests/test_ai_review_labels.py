"""
The AI review's labelled findings (scripts/ai_review_labels.py): each
round's numbered findings read from a version of the review comment, and
labelled held or not from the author's reply to that round.
"""
import importlib.util
import sys
from pathlib import Path

_SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(_SCRIPTS))
_spec = importlib.util.spec_from_file_location("ai_review_labels", _SCRIPTS / "ai_review_labels.py")
labels = importlib.util.module_from_spec(_spec)
sys.modules["ai_review_labels"] = labels
_spec.loader.exec_module(labels)

FULL = """<!-- ai-review:deepseek -->
### AI review (DeepSeek)

Full review of 6099de7 in 2 parts, 3 passes each.

1. **medium** · `frontend/src/lib/journal-stats.ts:30` — The fall misses a tie. Fails when: totals 0, 100, 100, 50. *(raised by 2 passes)*
2. **high** · `app/services/x.py` — A whole-file claim. Fails when: the file is empty.

<details><summary>Lows (1)</summary>

3. **low** · `frontend/src/components/trades/Scorecard.tsx:55` — The label drifts. Fails when: break-even is 99%.

</details>

---
<sub>Reviewed 6099de7 with `deepseek-flash`: 72,745 tokens read.</sub>"""

FIX = """<!-- ai-review:deepseek -->
### AI review (DeepSeek)

Review of the changes since 6099de7, at 8012911, in 1 part.

1. **medium** · `frontend/src/lib/journal-text.ts:243` — The wording breaks. Fails when: one band.

<details><summary>Earlier findings (3)</summary>

- medium · frontend/src/lib/journal-stats.ts:30 — The fall misses a tie.

</details>

---
<sub>Reviewed 8012911 with `deepseek-flash`: 6,321 tokens read.</sub>"""

NOTHING = """<!-- ai-review:deepseek -->
### AI review (DeepSeek)

Nothing to review at ff66972. Left out — docs: `tasks/lessons.md`."""


def test_a_round_lists_its_numbered_findings_lows_included():
    rnd = labels.parse_round(FULL)
    assert rnd["sha"] == "6099de7" and rnd["kind"] == "full"
    assert [(f["number"], f["severity"], f["path"], f["line"]) for f in rnd["findings"]] == [
        (1, "medium", "frontend/src/lib/journal-stats.ts", 30),
        (2, "high", "app/services/x.py", None),
        (3, "low", "frontend/src/components/trades/Scorecard.tsx", 55),
    ]
    first = rnd["findings"][0]
    assert first["defect"] == "The fall misses a tie."
    assert first["failure"] == "totals 0, 100, 100, 50."
    assert first["passes"] == 2


def test_a_fix_round_leaves_out_the_earlier_findings_it_repeats():
    rnd = labels.parse_round(FIX)
    assert rnd["sha"] == "8012911" and rnd["kind"] == "fix"
    assert [f["path"] for f in rnd["findings"]] == ["frontend/src/lib/journal-text.ts"]


def test_a_comment_with_nothing_to_review_is_no_round():
    assert labels.parse_round(NOTHING) is None


def test_each_reply_labels_the_latest_round_before_it():
    rounds = [
        {"at": "2026-12-19T10:00:00Z", "text": FULL},
        {"at": "2026-12-19T10:30:00Z", "text": NOTHING},  # a push with nothing to review
        {"at": "2026-12-19T11:00:00Z", "text": FIX},
    ]
    replies = [
        {"at": "2026-12-19T10:40:00Z", "body": "<!-- ai-review:reply -->\nHeld: 3\nDidn't hold: 1-2"},
        {"at": "2026-12-19T11:10:00Z", "body": "<!-- ai-review:reply -->\nHeld: 1\nDidn't hold: none"},
    ]
    found = labels.label_rounds(158, rounds, replies)
    assert [(f["sha"], f["number"], f["held"]) for f in found] == [
        ("6099de7", 1, False),
        ("6099de7", 2, False),
        ("6099de7", 3, True),
        ("8012911", 1, True),
    ]
    assert all(f["pr"] == 158 for f in found)


def test_a_finding_no_reply_answered_is_left_unlabelled():
    found = labels.label_rounds(158, [{"at": "2026-12-19T10:00:00Z", "text": FULL}], [])
    assert {f["held"] for f in found} == {None}


def test_a_rebuild_keeps_the_causes_graded_by_hand():
    found = labels.label_rounds(158, [{"at": "2026-12-19T10:00:00Z", "text": FULL}], [])
    kept = labels.keep_causes(found, [{"pr": 158, "sha": "6099de7", "number": 2, "defect": "A whole-file claim.",
                                      "cause": "outside the diff"}])
    assert [f.get("cause") for f in kept] == [None, "outside the diff", None]


def test_a_review_re_run_on_the_same_commit_is_its_own_round(  # #160's review
):
    rerun = FULL.replace("The fall misses a tie.", "A different first finding.")
    rounds = [{"at": "2026-12-19T10:00:00Z", "text": FULL}, {"at": "2026-12-19T12:00:00Z", "text": rerun}]
    replies = [{"at": "2026-12-19T12:30:00Z", "body": "<!-- ai-review:reply -->\nHeld: 1\nDidn't hold: 2-3"}]
    found = labels.label_rounds(158, rounds, replies)
    firsts = [f for f in found if f["number"] == 1]
    assert [(f["defect"], f["held"]) for f in firsts] == [("The fall misses a tie.", None), ("A different first finding.", True)]


def test_a_rebuild_doesnt_carry_a_cause_onto_another_finding_with_the_same_number():
    found = labels.label_rounds(158, [{"at": "2026-12-19T10:00:00Z", "text": FULL}], [])
    previous = [{"pr": 158, "sha": "6099de7", "number": 1, "defect": "Some other finding.", "cause": "misread"}]
    assert labels.keep_causes(found, previous)[0]["cause"] is None
