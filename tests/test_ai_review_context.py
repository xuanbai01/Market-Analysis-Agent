"""
The code a part of the AI review leans on (scripts/ai_review_context.py):
the changed files' imports, and the definitions their added lines use from
the rest of the repo, so a finding can be checked against them (#159's
plan, step 3: 31% of the findings that didn't hold rested on code outside
the diff).
"""
import importlib.util
import sys
from pathlib import Path

_SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(_SCRIPTS))
_spec = importlib.util.spec_from_file_location("ai_review_context", _SCRIPTS / "ai_review_context.py")
context = importlib.util.module_from_spec(_spec)
sys.modules["ai_review_context"] = context
_spec.loader.exec_module(context)
shards = sys.modules["ai_review_shards"]

REPO = {
    "app/services/report.py": '''import os
from app.services import trade_journal as tj
from app.services.money import usd, signed


def _local_helper(rows):
    """Same-file, outside the diff."""
    return [r for r in rows if r]


def build(rows):
    return tj.summarize(_local_helper(rows)), usd(os.environ["X"])
''',
    "app/services/money.py": '''def usd(value):
    """Dollars, rounded; keeps the sign."""
    return f"{'-' if value < 0 else ''}${abs(round(value))}"


def signed(value):
    return value
''',
    "app/services/trade_journal.py": '''from app.schemas.owner import JournalTotals


def summarize(rows) -> JournalTotals:
    """Totals of the closed parts."""
    return JournalTotals(realized=sum(rows))


def unrelated():
    return 1
''',
    "frontend/src/components/Chart.tsx": '''import { useState } from "react";

import { closedInFull, type Scope } from "../lib/stats";
import { EMPTY } from "../lib/schemas";

export function Chart({ positions }: { positions: Scope }) {
  const closed = closedInFull(positions);
  return closed.length;
}
''',
    "frontend/src/lib/stats.ts": '''import type { Position } from "./schemas";

/** Positions closed in full with a P&L, oldest first. */
export function closedInFull(positions: Position[]): Position[] {
  return positions
    .filter((p) => p.status === "closed" && p.realized !== null)
    .sort((a, b) => a.at.localeCompare(b.at));
}

export type Scope = Pick<Journal, "months">;

export interface Journal {
  months: string[];
}
''',
    "frontend/src/lib/schemas.ts": "export const EMPTY = { months: [] };\n",
}


def read(path):
    return REPO.get(path, "")


def diff(path, added):
    body = "".join(f"+{line}\n" for line in added)
    return shards.FileDiff(path, f"diff --git a/{path} b/{path}\n--- a/{path}\n+++ b/{path}\n@@ -1 +1 @@\n{body}")


def test_a_python_part_gets_its_imports_and_the_definitions_its_added_lines_use():
    part = [diff("app/services/report.py", ["def build(rows):", "    return tj.summarize(_local_helper(rows)), usd(os.environ[\"X\"])"])]
    text = context.part_context(part, read)
    assert "import os" in text  # the file's imports: "`os` isn't imported" can be checked
    assert "def usd(value):" in text and "keeps the sign" in text  # an imported helper
    assert "def summarize(rows) -> JournalTotals:" in text  # tj.summarize through a module alias
    assert "def _local_helper(rows):" in text  # a same-file helper outside the diff
    assert "def signed" not in text and "def unrelated" not in text  # imported or near, but unused


def test_a_definition_already_in_the_diff_is_not_repeated():
    part = [diff("app/services/report.py", ["def _local_helper(rows):", "    return _local_helper(rows)"])]
    assert "Same-file, outside the diff" not in context.part_context(part, read)


def test_a_typescript_part_gets_the_exports_it_uses_and_the_types_they_name():
    part = [diff("frontend/src/components/Chart.tsx", ["  const closed = closedInFull(positions);", "export function Chart({ positions }: { positions: Scope }) {"])]
    text = context.part_context(part, read)
    assert 'import { closedInFull, type Scope } from "../lib/stats";' in text
    assert "export function closedInFull(positions: Position[]): Position[] {" in text
    assert '.filter((p) => p.status === "closed" && p.realized !== null)' in text  # the whole body
    assert "export type Scope = Pick<Journal" in text
    assert "export interface Journal {" in text  # a type the definition names, one level down
    assert "export const EMPTY" not in text  # imported but not used: no definition


def test_the_context_keeps_to_its_budget_and_says_what_it_left_out(monkeypatch):
    monkeypatch.setattr(context, "CONTEXT_CHARS", 400)
    part = [diff("app/services/report.py", ["    return tj.summarize(_local_helper(rows)), usd(os.environ[\"X\"])"])]
    text = context.part_context(part, read)
    assert len(text) < 900
    assert "left out: over the budget" in text


def test_a_long_definition_is_cut_and_says_so(monkeypatch):
    monkeypatch.setattr(context, "MAX_DEFINITION_LINES", 3)
    part = [diff("frontend/src/components/Chart.tsx", ["  const closed = closedInFull(positions);"])]
    assert "(cut)" in context.part_context(part, read)


def test_a_part_with_nothing_to_add_gets_no_context():
    assert context.part_context([diff("docs/notes.txt", ["plain text"])], read) == ""
    assert context.part_context([diff("app/services/money.py", ["x = 1"])], read) == ""


def test_the_library_versions_come_from_the_pins_and_the_package_file():
    files = {
        "pyproject.toml": 'dependencies = [\n    "fastapi==0.168.3",\n    "pydantic==2.12.5",\n]\n',
        "frontend/package.json": '{"dependencies": {"zod": "^4.6.7", "react": "^18.3.1"}, "devDependencies": {"vitest": "^4.1.12"}}',
    }
    text = context.library_versions(lambda p: files.get(p, ""))
    assert "fastapi 0.168.3" in text and "pydantic 2.12.5" in text
    assert "zod ^4.6.7" in text and "vitest ^4.1.12" in text


def test_the_review_s_own_data_files_are_generated_not_reviewed():
    assert shards.is_generated("scripts/ai_review_labels.json")
    assert shards.is_generated("scripts/ai_review_replays/baseline-run-3.json")
    assert not shards.is_generated("scripts/ai_review.py")


def test_a_definition_another_file_of_the_part_shows_is_not_repeated():
    # Chart.tsx uses closedInFull; stats.ts is in the same part with that function in its diff.
    part = [diff("frontend/src/components/Chart.tsx", ["  const closed = closedInFull(positions);"]),
            diff("frontend/src/lib/stats.ts", ["export function closedInFull(positions: Position[]): Position[] {"])]
    text = context.part_context(part, read)
    assert "`frontend/src/lib/stats.ts` · `closedInFull`" not in text


def test_test_files_add_no_context():
    REPO["tests/test_report.py"] = "from app.services.money import usd\n\n\ndef helper():\n    return usd(1)\n"
    try:
        assert context.part_context([diff("tests/test_report.py", ["    return usd(1)", "    helper()"])], read) == ""
    finally:
        del REPO["tests/test_report.py"]


def test_one_level_down_brings_types_not_helper_functions():
    REPO["frontend/src/lib/calc.ts"] = (
        "export interface Totals {\n  sum: number;\n}\n\n"
        "function mean(values: number[]): number {\n  return values.reduce((a, b) => a + b, 0) / values.length;\n}\n\n"
        "export function total(values: number[]): Totals {\n  return { sum: mean(values) * values.length };\n}\n"
    )
    REPO["frontend/src/components/Use.tsx"] = 'import { total } from "../lib/calc";\n\nexport const x = total([1]);\n'
    try:
        text = context.part_context([diff("frontend/src/components/Use.tsx", ["export const x = total([1]);"])], read)
        assert "export interface Totals {" in text
        assert "function mean" not in text
    finally:
        del REPO["frontend/src/lib/calc.ts"], REPO["frontend/src/components/Use.tsx"]


def test_imports_come_first_then_what_the_lines_use_then_same_file_helpers(monkeypatch):
    part = [diff("app/services/report.py", ["    return tj.summarize(_local_helper(rows)), usd(os.environ[\"X\"])"])]
    text = context.part_context(part, read)
    order = [text.index(marker) for marker in ("` imports:", "· `usd`", "· `_local_helper`")]
    assert order == sorted(order)
