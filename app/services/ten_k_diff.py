"""
Year-over-year paragraph diff of a 10-K's Item 1A: which of this year's
risk paragraphs are new, which of last year's are gone, how many carried
over (verbatim or reworded). ``paragraph_diff`` explains how it gets the
all-pairs answer without paying for all pairs. Pure CPU work: ``ten_k``
runs it on the 10-K thread (``ten_k_parse.on_ten_k_thread``).
"""
from __future__ import annotations

from collections.abc import Iterator
from difflib import SequenceMatcher

from rapidfuzz.distance import LCSseq

# Default similarity threshold for paragraph-level fuzzy matching.
# 0.6 catches "we" → "the Company" rewordings while still flagging
# substantively different paragraphs as added/removed. Tunable per call.
DEFAULT_PARAGRAPH_SIMILARITY = 0.6


def paragraph_diff(
    current: list[str],
    prior: list[str],
    *,
    similarity_threshold: float = DEFAULT_PARAGRAPH_SIMILARITY,
) -> tuple[list[str], list[str], int]:
    """Bucket paragraphs into ``(added, removed, kept_count)``.

    A paragraph in ``current`` is added when its best
    ``SequenceMatcher(None, paragraph, candidate).ratio()`` against every
    paragraph in ``prior`` is below ``similarity_threshold``. Symmetric
    pass for removed. ``kept_count`` is ``len(current) - len(added)`` —
    the number of this year's risks that already appeared (verbatim or
    reworded) in last year's. Order is preserved.

    The result is exactly that all-pairs definition, computed without
    paying for all pairs. A real Item 1A runs to hundreds of paragraphs
    (RIVN 2026: ~550 a side, ~300 s for the naive scan), most of them
    carried over word for word:

      1. A paragraph present verbatim on the other side is kept with no
         fuzzy comparison.
      2. A candidate is compared with ``ratio()`` only if an upper bound
         on it reaches the threshold. The characters ``ratio()`` counts
         are its matching blocks, which run in order through both texts:
         a common subsequence, so no longer than the longest one (LCS).
         ``2·LCS / (len a + len b)``, in difflib's own arithmetic, can't
         be below ``ratio()``. RapidFuzz computes the LCS in C++, ~10 µs
         a pair against ~400 µs for ``ratio()``, and the bound is tight:
         any two English paragraphs share most of their letters, so
         difflib's ``quick_ratio()`` passed 92% of RIVN's pairs, while
         the LCS bound passes 1%. Length alone (what
         ``real_quick_ratio()`` checks) rules a candidate out before that.
      3. Each candidate that gets that far gets one reusable matcher with
         the candidate as ``seq2`` (difflib indexes ``seq2`` up front;
         ``set_seq1`` swaps the paragraph in cheaply). Argument order —
         and so autojunk, which only applies to ``seq2`` — matches the
         naive scan.
      4. Only "is the best ratio ≥ threshold" matters, so the scan stops
         at the first candidate that reaches it — and starts at the
         paragraph's proportional position, fanning outward, because
         risk factors mostly keep their order year to year. (Scan order
         can't change an any-match answer.)

    RIVN's diff took 20 CPU-seconds before step 2 and takes 0.7 now. A
    Fly shared CPU, once its burst allowance is spent, runs at 1/16 of a
    core: at that quota RIVN's tool fan-out took 347 s before and 43 s
    after. On 12 real filings this returns byte-identical results to the
    naive scan; see also the equivalence tests in ``tests/test_ten_k.py``.
    """
    added = _unmatched(current, prior, similarity_threshold)
    removed = _unmatched(prior, current, similarity_threshold)
    kept_count = len(current) - len(added)
    return added, removed, kept_count


def _outward_from(start: int, n: int) -> Iterator[int]:
    """Every index in ``range(n)``, nearest to ``start`` first:
    start, start+1, start-1, start+2, ..."""
    yield start
    for step in range(1, n):
        hi, lo = start + step, start - step
        if hi >= n and lo < 0:
            return
        if hi < n:
            yield hi
        if lo >= 0:
            yield lo


def _ratio_of(matches: int, length: int) -> float:
    """difflib's own ratio arithmetic (``difflib._calculate_ratio``). For a
    fixed length it never decreases as ``matches`` grows, so a bound on the
    matched characters gives a bound on the ratio with no rounding gap."""
    return 2.0 * matches / length if length else 1.0


def _unmatched(
    paragraphs: list[str], candidates: list[str], threshold: float
) -> list[str]:
    """Paragraphs with no candidate at ``ratio() >= threshold`` (see
    ``paragraph_diff`` for why this equals the all-pairs max)."""
    if not candidates:
        return list(paragraphs)
    verbatim = set(candidates)
    matchers: dict[int, SequenceMatcher] = {}  # built on first need
    scale = (len(candidates) - 1) / max(len(paragraphs) - 1, 1)

    def could_match(text: str, candidate: str) -> bool:
        length = len(text) + len(candidate)
        return (
            _ratio_of(min(len(text), len(candidate)), length) >= threshold
            and _ratio_of(LCSseq.similarity(text, candidate), length) >= threshold
        )

    def has_match(index: int, text: str) -> bool:
        if text in verbatim:
            return True
        for j in _outward_from(round(index * scale), len(candidates)):
            if not could_match(text, candidates[j]):
                continue
            m = matchers.get(j)
            if m is None:
                m = matchers[j] = SequenceMatcher(None, "", candidates[j])
            m.set_seq1(text)
            if m.ratio() >= threshold:
                return True
        return False

    return [p for i, p in enumerate(paragraphs) if not has_match(i, p)]
