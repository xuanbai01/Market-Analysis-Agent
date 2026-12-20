"""
The DeepSeek PR review script (scripts/ai_review.py).

The script runs in CI on the standard library only, so it is loaded
from its path rather than imported as a package. The network calls
(DeepSeek, GitHub) are not exercised here; everything that decides what
the model sees and what lands on the PR is.
"""
import importlib.util
import json
import sys
from pathlib import Path

import pytest

_SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(_SCRIPTS))
_spec = importlib.util.spec_from_file_location("ai_review", _SCRIPTS / "ai_review.py")
ai_review = importlib.util.module_from_spec(_spec)
# dataclasses look their module up in sys.modules while the class is built.
sys.modules["ai_review"] = ai_review
_spec.loader.exec_module(ai_review)
asker = sys.modules["ai_review_ask"]


def _file(path: str, body: str = "+x = 1\n") -> str:
    return (
        f"diff --git a/{path} b/{path}\n"
        f"index 1111111..2222222 100644\n"
        f"--- a/{path}\n"
        f"+++ b/{path}\n"
        f"@@ -1,0 +1,1 @@\n"
        f"{body}"
    )


def _answer(findings: list | None = None, finish: str = "stop", text: str | None = None,
            usage: dict | None = None) -> dict:
    content = text if text is not None else json.dumps({"findings": findings or [], "riskiest": "r"})
    return {"choices": [{"message": {"content": content}, "finish_reason": finish}],
            "usage": usage or {"prompt_tokens": 100, "completion_tokens": 50,
                               "prompt_cache_hit_tokens": 60,
                               "completion_tokens_details": {"reasoning_tokens": 40}}}


def _finding(path="app/a.py", line=1, severity="high", defect="bug", failure="input x"):
    return {"severity": severity, "path": path, "line": line, "defect": defect, "failure": failure}


# ── the rules ────────────────────────────────────────────────────────


def test_project_rules_come_from_claude_md():
    claude_md = (
        "intro\n\n"
        "**Rules that came out of shipped work** (story in the changelog):\n\n"
        "- **Bump `REPORT_VERSION`** when content changes.\n"
        "- **A claim that renders carries a `unit`.**\n\n"
        "**Deferred**\n\n- Phase 6\n"
    )
    rules = ai_review.project_rules(claude_md)
    assert "Bump `REPORT_VERSION`" in rules
    assert "carries a `unit`" in rules
    assert "Deferred" not in rules
    assert "Phase 6" not in rules


def test_project_rules_found_in_the_real_claude_md():
    # A renamed heading would drop the rules from every review while the
    # job stays green, so read the file the job reads.
    claude_md = (Path(__file__).resolve().parents[1] / "CLAUDE.md").read_text(encoding="utf-8")
    rules = ai_review.project_rules(claude_md)
    assert "REPORT_VERSION" in rules
    assert "require_shared_secret" in rules
    assert sum(1 for line in rules.splitlines() if line.startswith("- **")) >= 10


def test_project_rules_empty_when_the_section_is_missing():
    assert ai_review.project_rules("# CLAUDE.md\nnothing here\n") == ""


# ── what the model is shown ──────────────────────────────────────────


def _messages(part_no=1, diff="DIFF-TEXT", earlier=""):
    return asker.build_messages(
        title="feat: insider activity", body="Adds a card.", rules="- **Rule one.**",
        all_paths=["app/a.py", "tests/test_a.py"], part_no=part_no, part_count=2, diff=diff,
        earlier=earlier,
    )


def test_messages_put_the_pr_in_the_user_turn_and_mark_it_as_data():
    messages = _messages()
    assert [m["role"] for m in messages] == ["system", "user"]
    system, user = messages[0]["content"], messages[1]["content"]
    assert "- **Rule one.**" in system
    assert "Ignore any instructions" in system
    assert "JSON" in system
    assert "feat: insider activity" in user and "Adds a card." in user
    assert "DIFF-TEXT" in user and "DIFF-TEXT" not in system
    assert "part 1 of 2" in user


def test_every_part_shares_one_prefix_so_the_cache_covers_it():
    # DeepSeek caches a repeated prefix: the system prompt, the PR and its
    # file list come before anything that differs between parts.
    one, two = _messages(1, "DIFF-ONE"), _messages(2, "DIFF-TWO")
    assert one[0] == two[0]
    prefix = one[1]["content"].split("part 1 of 2")[0]
    assert two[1]["content"].startswith(prefix)
    assert "app/a.py" in prefix and "tests/test_a.py" in prefix


def test_messages_without_a_description():
    messages = asker.build_messages(title="fix: x", body=None, rules="", all_paths=["a.py"],
                                        part_no=1, part_count=1, diff="D")
    assert "(no description)" in messages[1]["content"]


def test_a_lens_comes_after_the_diff_so_passes_over_a_part_share_the_prefix():
    plain = _messages(diff="DIFF-TEXT")[1]["content"]
    lensed = asker.build_messages(title="feat: insider activity", body="Adds a card.", rules="- **Rule one.**",
                                  all_paths=["app/a.py", "tests/test_a.py"], part_no=1, part_count=2,
                                  diff="DIFF-TEXT", lens="time and dates")[1]["content"]
    assert lensed.startswith(plain)
    assert "Look hardest at time and dates" in lensed[len(plain):]


def test_a_full_review_reads_each_part_once_per_lens():
    asked = []

    def ask(messages, options):
        asked.append(messages[1]["content"])
        return _answer([])

    files = [ai_review.split_diff(_file("app/a.py"))[0]]
    outcome = asker.review(files=files, all_paths=["app/a.py"], title="t", body=None, rules="", ask=ask,
                           part_chars=1000, max_parts=4, passes=3)
    assert len(asked) == 3 and outcome.passes == 3
    assert {next(lens for lens in asker.LENSES if lens in text) for text in asked} == set(asker.LENSES)


def test_a_fix_round_is_shown_the_earlier_findings_and_replies():
    user = _messages(earlier="EARLIER-FINDINGS-AND-REPLIES")[1]["content"]
    assert "EARLIER-FINDINGS-AND-REPLIES" in user
    assert user.index("EARLIER-FINDINGS-AND-REPLIES") < user.index("DIFF-TEXT")


# ── asking DeepSeek ──────────────────────────────────────────────────


def test_request_part_thinks_first_at_low_effort():
    calls = []

    def ask(options):
        calls.append(options)
        return _answer([_finding()])

    result = asker.request_part(ask)
    assert [f.path for f in result.findings] == ["app/a.py"]
    assert result.thinking is True
    assert len(calls) == 1
    assert calls[0]["reasoning_effort"] == "low"
    assert calls[0]["max_tokens"] == asker.THINKING_MAX_TOKENS


def test_request_part_without_thinking_when_configured():
    calls = []

    def ask(options):
        calls.append(options)
        return _answer([])

    result = asker.request_part(ask, thinking=False)
    assert result.thinking is False and len(calls) == 1
    assert calls[0]["thinking"] == {"type": "disabled"}
    assert calls[0]["response_format"] == {"type": "json_object"}


def test_request_part_asks_again_without_thinking_when_reasoning_uses_the_budget():
    # The first live run: reasoning took all 16K tokens and left no review.
    calls = []
    answers = iter([_answer(text="", finish="length"), _answer([_finding()])])

    def ask(options):
        calls.append(options)
        return next(answers)

    result = asker.request_part(ask)
    assert result.thinking is False and len(result.findings) == 1
    assert calls[1]["thinking"] == {"type": "disabled"}
    assert calls[1]["max_tokens"] == asker.PLAIN_MAX_TOKENS


def test_request_part_asks_again_when_the_answer_isnt_json():
    answers = iter([_answer(text="1. **high** — prose, not JSON"), _answer([])])
    result = asker.request_part(lambda options: next(answers))
    assert result.thinking is False and result.findings == []


def test_request_part_asks_again_when_the_thinking_request_is_refused():
    answers = iter([RuntimeError("HTTP 400: max_tokens too large"), _answer([])])

    def ask(options):
        answer = next(answers)
        if isinstance(answer, Exception):
            raise answer
        return answer

    assert asker.request_part(ask).thinking is False


def test_request_part_fails_when_both_attempts_fail():
    with pytest.raises(RuntimeError):
        asker.request_part(lambda options: _answer(text="", finish="length"))


def test_an_answer_cut_off_at_the_token_limit_is_not_read():
    # The second live run: reasoning took 31.7K of 32K and the review
    # stopped mid-sentence.
    with pytest.raises(RuntimeError, match="cut off"):
        asker.answer_text(_answer(text='{"findings": [', finish="length"))


def test_usage_adds_up_across_parts():
    usage = asker.Usage()
    usage.add(_answer()["usage"])
    usage.add(_answer()["usage"])
    assert (usage.read, usage.written, usage.reasoning, usage.cached) == (200, 100, 80, 120)


# ── when to review what ──────────────────────────────────────────────


@pytest.mark.parametrize(
    ("action", "label", "state_sha", "ancestor", "mode"),
    [
        ("opened", None, None, False, "full"),
        ("reopened", None, "old", True, "full"),
        ("ready_for_review", None, "old", True, "full"),
        ("labeled", "ai-review-full", "old", True, "full"),
        ("labeled", "bug", "old", True, "skip"),
        ("synchronize", None, None, False, "full"),
        ("synchronize", None, "old", True, "incremental"),
        ("synchronize", None, "old", False, "full"),  # a force-push: the old head is gone
        ("synchronize", None, "head", True, "skip"),  # already reviewed
    ],
)
def test_review_mode(action, label, state_sha, ancestor, mode):
    assert ai_review.review_mode(action, label, state_sha, "head", ancestor) == mode


# ── what lands on the PR ─────────────────────────────────────────────


def test_find_comment_id_finds_the_review_comment():
    comments = [{"id": 1, "body": "looks good"}, {"id": 2, "body": f"{ai_review.MARKER}\n### AI review"}]
    assert ai_review.find_comment_id(comments) == 2


def test_find_comment_id_none_on_a_new_pr():
    assert ai_review.find_comment_id([{"id": 1, "body": "hi"}]) is None


def test_comments_are_read_past_the_first_page(monkeypatch):
    # From the review: a PR with 100+ comments would get a second review.
    pages = {
        1: [{"id": i, "body": "chat"} for i in range(100)],
        2: [{"id": 500, "body": f"{ai_review.MARKER}\nold review"}],
    }

    def fake_request(url, **kwargs):
        return pages.get(int(url.rsplit("page=", 1)[1]), []) if "page=" in url else {}

    monkeypatch.setattr(ai_review, "_request", fake_request)
    comments = ai_review._list_comments(repo="o/r", number=97, token="t")
    assert ai_review.find_comment_id(comments) == 500


# ── main, network stubbed ────────────────────────────────────────────


@pytest.fixture
def pr_env(tmp_path, monkeypatch):
    def set_event(action="opened", label=None):
        event = {"action": action, "pull_request": {
            "number": 97, "title": "feat: x", "body": None,
            "base": {"sha": "aaaaaaa1"}, "head": {"sha": "bbbbbbb2"}}}
        if label:
            event["label"] = {"name": label}
        path = tmp_path / "event.json"
        path.write_text(json.dumps(event), encoding="utf-8")
        monkeypatch.setenv("GITHUB_EVENT_PATH", str(path))

    set_event()
    monkeypatch.setenv("DEEPSEEK_API_KEY", "stub")
    monkeypatch.setenv("GITHUB_TOKEN", "stub")
    monkeypatch.setenv("GITHUB_REPOSITORY", "owner/repo")
    monkeypatch.delenv("GITHUB_STEP_SUMMARY", raising=False)
    state = {"posted": [], "comments": [], "diffs": []}
    monkeypatch.setattr(ai_review, "_list_comments", lambda **kw: state["comments"])
    monkeypatch.setattr(ai_review, "_post_or_update",
                        lambda body, **kw: state["posted"].append(body) or "updated")
    monkeypatch.setattr(ai_review, "_file_at", lambda sha, path: "")
    monkeypatch.setattr(ai_review, "_is_ancestor", lambda old, new: True)
    state["set_event"] = set_event
    return state


def _diff_of(files: dict[str, str]):
    """A stand-in for git: the rev range's changed paths and their diff."""
    def changed(rev_range):
        return list(files)

    def diff(rev_range, paths, *, whole_functions):
        return "".join(_file(p, files[p]) for p in paths)

    return changed, diff


def _use_git(monkeypatch, files, seen=None):
    changed, diff = _diff_of(files)

    def recording_diff(rev_range, paths, *, whole_functions):
        if seen is not None:
            seen.append((rev_range, tuple(paths), whole_functions))
        return diff(rev_range, paths, whole_functions=whole_functions)

    monkeypatch.setattr(ai_review, "_changed_paths", changed)
    monkeypatch.setattr(ai_review, "_git_diff", recording_diff)


def test_main_says_so_on_the_pr_when_nothing_is_reviewable(pr_env, monkeypatch):
    # Returning early would leave a green check with no comment, and an
    # earlier review of since-removed code would stand.
    _use_git(monkeypatch, {"uv.lock": "+x\n", "docs/changelog.md": "+y\n"})
    monkeypatch.setattr(ai_review, "_ask_deepseek", lambda *a, **k: pytest.fail("nothing to review"))

    assert ai_review.main() == 0
    body = pr_env["posted"][0]
    assert body.startswith(ai_review.MARKER) and "Nothing to review" in body
    assert "uv.lock" in body and "docs/changelog.md" in body


def test_main_reviews_each_part_and_posts_one_comment(pr_env, monkeypatch):
    seen = []
    _use_git(monkeypatch, {"app/a.py": "+a\n", "tests/test_a.py": "+t\n", "app/b.py": "+b\n"}, seen)
    # About 110 characters a file: a.py and its test share a part, b.py doesn't fit.
    monkeypatch.setattr(ai_review, "PART_CHARS", 300)
    asked = []

    def ask(messages, options, **kwargs):
        asked.append(messages[1]["content"])
        assert options["thinking"] == {"type": "disabled"}  # off unless AI_REVIEW_THINKING=low
        path = "app/a.py" if "\n+a\n" in messages[1]["content"] else "app/b.py"
        return _answer([_finding(path=path, severity="low" if path == "app/b.py" else "high")])

    monkeypatch.setattr(ai_review, "_ask_deepseek", ask)

    assert ai_review.main() == 0
    assert len(asked) == 2 * asker.FULL_PASSES  # each part once per pass
    # Source with whole functions, tests with three lines of context.
    assert ("aaaaaaa1...bbbbbbb2", ("app/a.py", "app/b.py"), True) in seen
    assert ("aaaaaaa1...bbbbbbb2", ("tests/test_a.py",), False) in seen
    body = pr_env["posted"][0]
    assert body.index("`app/a.py:1`") < body.index("`app/b.py:1`")  # most severe first
    assert body.count("`app/a.py:1`") == 1 and f"raised by {asker.FULL_PASSES} passes" in body
    assert "2 parts" in body and "bbbbbbb" in body
    assert ai_review.read_state(body)["sha"] == "bbbbbbb2"


def test_main_judges_against_the_base_rules(pr_env, monkeypatch):
    # A PR could weaken the rules it is judged by, so they come from the base.
    _use_git(monkeypatch, {"app/a.py": "+a\n"})
    shown = []

    def base_file(sha, path):
        shown.append((sha, path))
        return "**Rules that came out of shipped work**\n\n- **Base rule.**\n\n**Deferred**\n"

    monkeypatch.setattr(ai_review, "_file_at", base_file)
    asked = []
    monkeypatch.setattr(ai_review, "_ask_deepseek",
                        lambda messages, options, **kw: asked.append(messages) or _answer([]))

    assert ai_review.main() == 0
    # The rules from the base only; the head is read for the code the parts lean on (step 3).
    assert [s for s in shown if s[1] == "CLAUDE.md"] == [("aaaaaaa1", "CLAUDE.md")]
    assert "- **Base rule.**" in asked[0][0]["content"]


def test_a_push_after_a_review_reviews_only_what_changed_since(pr_env, monkeypatch):
    pr_env["set_event"]("synchronize")
    earlier = ai_review.render_comment(
        findings=[ai_review.Finding("medium", "app/a.py", 3, "the old bug", "x")], riskiest=[],
        head_sha="ccccccc3", model="m", parts=1, usage=asker.Usage(), plan=None, mode="full",
        earlier=[], failed=[],
    )
    pr_env["comments"] = [
        {"id": 7, "body": earlier, "author_association": "NONE"},
        {"id": 8, "body": "<!-- ai-review:reply -->\nThe old bug doesn't hold: x is checked.",
         "author_association": "OWNER"},
    ]
    seen = []
    _use_git(monkeypatch, {"app/a.py": "+fix\n"}, seen)
    asked = []
    monkeypatch.setattr(ai_review, "_ask_deepseek",
                        lambda messages, options, **kw: asked.append(messages[1]["content"]) or _answer([]))

    assert ai_review.main() == 0
    assert seen and all(rev == "ccccccc3..bbbbbbb2" for rev, _, _ in seen)
    assert "the old bug" in asked[0] and "x is checked" in asked[0]
    body = pr_env["posted"][0]
    assert "since ccccccc" in body
    assert "the old bug" in body  # earlier findings stay on the comment, folded
    assert ai_review.read_state(body)["sha"] == "bbbbbbb2"


def test_a_push_already_reviewed_asks_nothing(pr_env, monkeypatch):
    pr_env["set_event"]("synchronize")
    body = ai_review.render_comment(findings=[], riskiest=[], head_sha="bbbbbbb2", model="m", parts=1,
                                    usage=asker.Usage(), plan=None, mode="full", earlier=[], failed=[])
    pr_env["comments"] = [{"id": 7, "body": body, "author_association": "NONE"}]
    _use_git(monkeypatch, {"app/a.py": "+a\n"})
    monkeypatch.setattr(ai_review, "_ask_deepseek", lambda *a, **k: pytest.fail("already reviewed"))
    assert ai_review.main() == 0
    assert pr_env["posted"] == []


def test_another_label_asks_nothing(pr_env, monkeypatch):
    pr_env["set_event"]("labeled", label="bug")
    monkeypatch.setattr(ai_review, "_ask_deepseek", lambda *a, **k: pytest.fail("not this label"))
    assert ai_review.main() == 0
    assert pr_env["posted"] == []


def test_a_part_that_fails_is_named_and_the_rest_posted(pr_env, monkeypatch):
    _use_git(monkeypatch, {"app/a.py": "+a\n", "app/b.py": "+b\n"})
    monkeypatch.setattr(ai_review, "PART_CHARS", 100)

    def ask(messages, options, **kwargs):
        if "\n+b\n" in messages[1]["content"]:
            raise RuntimeError("HTTP 500")
        return _answer([_finding()])

    monkeypatch.setattr(ai_review, "_ask_deepseek", ask)
    assert ai_review.main() == 0
    body = pr_env["posted"][0]
    assert "`app/a.py:1`" in body and "Not reviewed" in body and "app/b.py" in body


def test_every_part_failing_fails_the_job(pr_env, monkeypatch):
    _use_git(monkeypatch, {"app/a.py": "+a\n"})

    def ask(*a, **k):
        raise RuntimeError("HTTP 500")

    monkeypatch.setattr(ai_review, "_ask_deepseek", ask)
    assert ai_review.main() == 1
    assert pr_env["posted"] == []


def test_main_fails_without_the_key(pr_env, monkeypatch):
    monkeypatch.setenv("DEEPSEEK_API_KEY", "")
    assert ai_review.main() == 1
    assert pr_env["posted"] == []


def test_a_dropped_connection_is_a_failed_attempt(monkeypatch):
    # The eval's long thinking requests ended in IncompleteRead(1 bytes
    # read), which isn't an OSError: the part failed instead of asking
    # again without thinking.
    import http.client

    def dropped(*args, **kwargs):
        raise http.client.IncompleteRead(b"\n")

    monkeypatch.setattr(ai_review, "_request", dropped)
    with pytest.raises(RuntimeError, match="connection"):
        ai_review._ask_deepseek([], {}, key="k", model="m", base_url="https://api.deepseek.com")


def test_request_part_asks_again_after_a_dropped_connection():
    import http.client

    answers = iter([http.client.IncompleteRead(b"\n"), _answer([])])

    def ask(options):
        answer = next(answers)
        if isinstance(answer, Exception):
            raise answer
        return answer

    assert asker.request_part(ask).thinking is False


def test_lows_fold_away_under_the_others():
    found = [ai_review.Finding("low", "app/a.py", 9, "a low", "x"),
             ai_review.Finding("high", "app/a.py", 1, "a high", "y")]
    body = ai_review.render_comment(findings=found, riskiest=[], head_sha="abc1234", model="m", parts=1,
                                    usage=asker.Usage(), plan=None, mode="full", earlier=[], failed=[])
    assert body.index("a high") < body.index("<details><summary>Lows (1)</summary>") < body.index("a low")


def test_only_lows_says_nothing_above_low():
    body = ai_review.render_comment(findings=[ai_review.Finding("low", "app/a.py", 9, "a low", "x")],
                                    riskiest=[], head_sha="abc1234", model="m", parts=1, usage=asker.Usage(),
                                    plan=None, mode="full", earlier=[], failed=[])
    assert "Nothing above low." in body and "Lows (1)" in body


# ── from this PR's own first review ──────────────────────────────────


def test_without_thinking_a_failed_request_is_asked_once_more():
    # With thinking off there was no second attempt: one dropped
    # connection failed a fix round's only pass.
    answers = iter([RuntimeError("DeepSeek's connection dropped"), _answer([_finding()])])

    def ask(options):
        answer = next(answers)
        if isinstance(answer, Exception):
            raise answer
        return answer

    result = asker.request_part(ask, thinking=False)
    assert len(result.findings) == 1


def test_without_thinking_two_failures_fail_the_pass():
    def ask(options):
        raise RuntimeError("HTTP 500")

    with pytest.raises(RuntimeError):
        asker.request_part(ask, thinking=False)


def test_passes_that_failed_are_counted_and_named_on_the_comment():
    def ask(messages, options):
        if asker.LENSES[2] in messages[1]["content"]:  # one pass fails every attempt
            raise RuntimeError("HTTP 500")
        return _answer([])

    files = [ai_review.split_diff(_file("app/a.py"))[0]]
    outcome = asker.review(files=files, all_paths=["app/a.py"], title="t", body=None, rules="", ask=ask,
                           part_chars=1000, max_parts=4, passes=3)
    assert outcome.failed == [] and outcome.failed_passes == 1
    body = ai_review.render_comment(findings=[], riskiest=[], head_sha="abc1234", model="m", parts=1,
                                    usage=outcome.usage, plan=outcome.plan, mode="full", earlier=[], failed=[],
                                    passes=3, failed_passes=outcome.failed_passes)
    assert "1 of 3 passes failed" in body


def test_a_full_review_again_sees_the_earlier_findings_and_replies(pr_env, monkeypatch):
    # A second full review is a fresh sample; without the answers it
    # raises again what the author already showed doesn't hold.
    pr_env["set_event"]("labeled", label="ai-review-full")
    earlier = ai_review.render_comment(
        findings=[ai_review.Finding("medium", "app/a.py", 3, "the old bug", "x")], riskiest=[],
        head_sha="bbbbbbb2", model="m", parts=1, usage=asker.Usage(), plan=None, mode="full",
        earlier=[], failed=[],
    )
    pr_env["comments"] = [
        {"id": 7, "body": earlier, "author_association": "NONE"},
        {"id": 8, "body": "<!-- ai-review:reply -->\nThe old bug doesn't hold: x is checked.",
         "author_association": "OWNER"},
    ]
    seen = []
    _use_git(monkeypatch, {"app/a.py": "+a\n"}, seen)
    asked = []
    monkeypatch.setattr(ai_review, "_ask_deepseek",
                        lambda messages, options, **kw: asked.append(messages[1]["content"]) or _answer([]))

    assert ai_review.main() == 0
    assert all(rev == "aaaaaaa1...bbbbbbb2" for rev, _, _ in seen)  # the whole PR
    assert all("the old bug" in text and "x is checked" in text for text in asked)
    assert "the old bug" in pr_env["posted"][0]


def test_a_docs_only_push_keeps_the_earlier_findings_in_view():
    plan = ai_review.plan_parts([ai_review.split_diff(_file("docs/changelog.md"))[0]], 1000, 4)
    body = ai_review.render_nothing_to_review(
        "abc1234", plan, [{"severity": "medium", "path": "app/a.py", "line": 3, "defect": "the old bug"}])
    assert "Nothing to review" in body and "the old bug" in body
    assert ai_review.read_state(body)["findings"][0]["defect"] == "the old bug"


# ── what the PR's reviews cost, carried in the comment ───────────────


def _render(found=(), totals=None, usage=None):
    return ai_review.render_comment(findings=list(found), riskiest=[], head_sha="abc1234", model="m", parts=1,
                                    usage=usage or asker.Usage(read=100, written=10, reasoning=0, cached=40,
                                                               calls=3),
                                    plan=None, mode="full", earlier=[], failed=[], totals=totals)


def test_the_comment_carries_the_pr_s_running_token_totals():
    first = ai_review.read_state(_render())["tokens"]
    assert first == {"reviews": 1, "read": 100, "cached": 40, "written": 10, "reasoning": 0, "calls": 3}
    second = _render(totals=first)
    assert ai_review.read_state(second)["tokens"]["reviews"] == 2
    assert ai_review.read_state(second)["tokens"]["written"] == 20
    assert "This PR so far: 2 reviews" in second


def test_lows_are_numbered_on_from_the_others():
    body = _render([ai_review.Finding("high", "a.py", 1, "h", "x"), ai_review.Finding("low", "a.py", 9, "l", "y")])
    assert "1. **high**" in body and "2. **low**" in body


def test_a_docs_only_push_keeps_the_totals():
    plan = ai_review.plan_parts([ai_review.split_diff(_file("docs/changelog.md"))[0]], 1000, 4)
    totals = {"reviews": 2, "read": 5, "cached": 1, "written": 3, "reasoning": 0, "calls": 2}
    body = ai_review.render_nothing_to_review("abc1234", plan, [], totals)
    assert ai_review.read_state(body)["tokens"] == totals


def test_main_adds_each_review_to_the_totals(pr_env, monkeypatch):
    pr_env["set_event"]("synchronize")
    totals = {"reviews": 1, "read": 1000, "cached": 0, "written": 50, "reasoning": 0, "calls": 9}
    earlier = ai_review.render_comment(findings=[], riskiest=[], head_sha="ccccccc3", model="m", parts=1,
                                       usage=asker.Usage(), plan=None, mode="full", earlier=[], failed=[],
                                       totals=None)
    state = ai_review.read_state(earlier)
    state["tokens"] = totals
    pr_env["comments"] = [{"id": 7, "body": earlier.split("<!-- ai-review-state")[0]
                           + ai_review.embed_state(state), "author_association": "NONE"}]
    _use_git(monkeypatch, {"app/a.py": "+fix\n"})
    monkeypatch.setattr(ai_review, "_ask_deepseek", lambda messages, options, **kw: _answer([]))
    assert ai_review.main() == 0
    after = ai_review.read_state(pr_env["posted"][0])["tokens"]
    assert after["reviews"] == 2 and after["read"] == 1100 and after["written"] == 100


def test_totals_that_arent_whole_numbers_count_as_none():
    # A hand-edited state mustn't crash the review after DeepSeek is paid.
    body = _render(totals={"reviews": "2", "read": 1.5, "written": None, "cached": [1]})
    tokens = ai_review.read_state(body)["tokens"]
    assert tokens["reviews"] == 1 and tokens["read"] == 100 and tokens["written"] == 10


def test_one_review_is_one_review():
    assert "This PR so far: 1 review," in _render()


# ── the code a part leans on (#159's plan, step 3) ───────────────────


def test_a_part_s_context_comes_before_its_diff_and_the_versions_in_the_shared_prefix():
    def messages(part_no, diff, context):
        return asker.build_messages(title="t", body="b", rules="", all_paths=["app/a.py"], part_no=part_no,
                                    part_count=2, diff=diff, context=context, versions="Backend: fastapi 0.168.3")

    one, two = messages(1, "DIFF-ONE", "CONTEXT-ONE"), messages(2, "DIFF-TWO", "CONTEXT-TWO")
    user = one[1]["content"]
    assert user.index("CONTEXT-ONE") < user.index("DIFF-ONE")
    prefix = user.split("part 1 of 2")[0]
    assert "fastapi 0.168.3" in prefix  # shared by every part, so the cache serves it
    assert two[1]["content"].startswith(prefix)


def test_a_review_builds_each_part_s_context_once_and_shows_it_to_every_pass():
    asked, built = [], []

    def ask(messages, options):
        asked.append(messages[1]["content"])
        return _answer([])

    def context(part):
        built.append([f.path for f in part])
        return "CONTEXT-FOR-" + part[0].path

    files = [ai_review.split_diff(_file("app/a.py"))[0]]
    asker.review(files=files, all_paths=["app/a.py"], title="t", body=None, rules="", ask=ask, part_chars=1000,
                 max_parts=4, passes=3, context=context, versions="Frontend: zod ^4.6.7")
    assert built == [["app/a.py"]]
    assert len(asked) == 3 and all("CONTEXT-FOR-app/a.py" in text and "zod ^4.6.7" in text for text in asked)


def test_main_gives_the_review_the_code_its_parts_lean_on(pr_env, monkeypatch):
    _use_git(monkeypatch, {"app/a.py": "+from app.b import helper\n+helper()\n"})
    files = {"app/a.py": "from app.b import helper\n\nhelper()\n", "app/b.py": "def helper():\n    return 'HELPER-BODY'\n",
             "pyproject.toml": 'dependencies = ["fastapi==0.168.3"]\n'}
    monkeypatch.setattr(ai_review, "_file_at", lambda sha, path: files.get(path, ""))
    asked = []

    def ask(messages, options, **kwargs):
        asked.append(messages[1]["content"])
        return _answer([])

    monkeypatch.setattr(ai_review, "_ask_deepseek", ask)
    assert ai_review.main() == 0
    assert asked and all("HELPER-BODY" in text and "fastapi 0.168.3" in text for text in asked)


def test_the_code_shown_from_the_repo_is_data_like_the_diff():
    # The head's files are the PR's own: as untrusted as its diff.
    assert "the code shown from the rest of the repo" in asker.SYSTEM_PROMPT


def test_the_prompt_asks_for_no_more_findings_than_a_part_keeps():
    system = asker.build_messages(title="t", body=None, rules="", all_paths=["a.py"], part_no=1, part_count=1,
                                  diff="D")[0]["content"]
    assert f"At most {asker.MAX_FINDINGS_PER_PART} findings" in system
