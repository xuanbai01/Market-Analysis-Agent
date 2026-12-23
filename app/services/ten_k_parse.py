"""
The one parse of a 10-K, and the Item 1 / Item 1A anchors over it.

``ten_k`` (the tools) reads a filing through ``flat_filing``: its text
with whitespace collapsed, for ``section_text``, and its leaf paragraphs,
for ``section_paragraphs`` and the risk diff (``ten_k_diff``).

## One parse per filing, on a worker thread

A large 10-K is big: JPM's runs to 12.9M characters and 140K tags. With
BeautifulSoup each parse took 7.5 s and ~140 MB, a report parsed its two
10-Ks five times (text and paragraphs separately, business and risk
tools separately), all on the event loop, and on 2026-11-14 the 512 MB
Fly machine was killed in the middle of JPM's report. So each filing is
parsed once, by lxml, into both its text and its paragraphs, on a thread
of its own (``_TEN_K_EXECUTOR``, which also runs the paragraph diff, one
piece at a time), and the result is kept for the next tool
(``_FLAT_CACHE``). The parse streams (``parse_filing_html``): the full
lxml tree of JPM's 10-K took ~110 MB on Linux and still left the machine
short, so each element is collapsed into its text as soon as it ends
(~55 MB). On the 19 filings compared, sections are identical to
BeautifulSoup's and to the full-tree parse.
"""
from __future__ import annotations

import asyncio
import re
from collections import OrderedDict
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any, TypeVar

from lxml import etree

# Below this threshold, a "matched" section is assumed to be a TOC
# entry rather than the real content. Item 1 / Item 1A in a typical
# 10-K is 10-150 KB; even a tiny filer's section runs at least a few
# thousand chars. 500 is comfortably above any TOC pattern but well
# below any real section.
_MIN_SECTION_CHARS = 500


# Anchor patterns. The regex uses ``\bitem\s+1\b`` style with
# ``re.IGNORECASE`` so headers like "Item 1.", "ITEM 1.", "Item 1 -"
# all match. Multi-character whitespace and non-breaking spaces are
# normalized to single spaces before this layer sees the text.
_SECTION_ANCHORS: dict[str, tuple[re.Pattern[str], list[re.Pattern[str]]]] = {
    "Item 1": (
        re.compile(r"\bitem\s+1\b\.?\s*(?:business|the\s+company)", re.IGNORECASE),
        [
            re.compile(r"\bitem\s+1a\b\.?\s*risk", re.IGNORECASE),
            re.compile(r"\bitem\s+2\b", re.IGNORECASE),
        ],
    ),
    "Item 1A": (
        re.compile(r"\bitem\s+1a\b\.?\s*risk", re.IGNORECASE),
        [
            re.compile(r"\bitem\s+1b\b", re.IGNORECASE),
            re.compile(r"\bitem\s+2\b", re.IGNORECASE),
        ],
    ),
}

SECTION_TITLES: dict[str, str] = {
    "Item 1": "Business",
    "Item 1A": "Risk Factors",
}


# Block-level tags whose text content we treat as one paragraph. Used by
# the paragraph-aware extractor that backs the year-over-year risk diff.
# Headings count too: in real 10-Ks, "Item 1A. Risk Factors" lives in
# its own block element and we anchor on that block.
_PARAGRAPH_BLOCK_TAGS = (
    "p", "div", "li", "section", "article",
    "h1", "h2", "h3", "h4", "h5", "h6",
    "tr",
)

_BLOCK_TAGS = frozenset(_PARAGRAPH_BLOCK_TAGS)
_SKIPPED_TAGS = frozenset(("script", "style"))
_WHITESPACE = re.compile(r"\s+")
# Marks a collapsed element that is, or holds, a block element.
_HOLDS_BLOCK = "data-flat-block"
# Characters fed to the parser at a time; the document is never encoded whole.
_FEED_CHARS = 1 << 20

_T = TypeVar("_T")


@dataclass(frozen=True)
class FlatFiling:
    """A 10-K reduced to what the extractors read. ``text`` is the whole
    document with whitespace collapsed; ``paragraphs`` are its leaf block
    elements in order (a block holding other blocks is skipped, since
    its children carry the same text)."""

    text: str
    paragraphs: tuple[str, ...]


def _pull_parser() -> etree.HTMLPullParser:
    """A parser per parse (lxml parsers mustn't be shared across threads).
    The text is already decoded, so the parser is told it's UTF-8 and the
    document's own ``<?xml encoding=...?>`` declaration is ignored.
    ``huge_tree`` lifts libxml2's limits on very large documents."""
    return etree.HTMLPullParser(
        events=("end",),
        encoding="utf-8",
        huge_tree=True,
        remove_comments=True,
        remove_pis=True,
    )


def parse_filing_html(html: str) -> FlatFiling:
    """The one parse of a 10-K: HTML → text and paragraphs, streamed.

    The full tree of a big 10-K is the largest thing a report holds (JPM's:
    140K elements, ~110 MB on Linux), so it is collapsed as it is read.
    When an element ends, its text and its children (with their tails) are
    complete: its subtree's text, adjacent pieces joined by a space so
    inline tags don't run words together, replaces its children, leaving a
    childless element holding one string. What is in memory at any moment
    is the open elements and, under each, its finished children reduced to
    one string apiece (~55 MB for JPM). The result equals joining
    ``itertext()`` over the full tree; script and style contribute nothing
    but their tails.
    """
    if not html.strip():
        return FlatFiling(text="", paragraphs=())
    paragraphs: list[str] = []
    last: Any = None

    def collapse(element: Any) -> None:
        nonlocal last
        tag = element.tag if isinstance(element.tag, str) else ""
        holds_block = False
        text: str | None = None
        if tag not in _SKIPPED_TAGS:
            pieces = [element.text] if element.text is not None else []
            for child in element:
                if child.text:
                    pieces.append(child.text)
                if child.tail is not None:
                    pieces.append(child.tail)
                holds_block = holds_block or child.get(_HOLDS_BLOCK) is not None
            text = " ".join(pieces)
        if tag in _BLOCK_TAGS and not holds_block and text:
            paragraph = _WHITESPACE.sub(" ", text).strip()
            if paragraph:
                paragraphs.append(paragraph)
        # The tail is left alone: the parser may still be adding to it.
        element.clear(keep_tail=True)
        element.text = text
        if holds_block or tag in _BLOCK_TAGS:
            element.set(_HOLDS_BLOCK, "")
        last = element

    # A parser error is not caught: the tool fails and the report says so,
    # rather than showing an empty Business or Risk card as if it were real.
    parser = _pull_parser()
    for start in range(0, len(html), _FEED_CHARS):
        parser.feed(html[start : start + _FEED_CHARS].encode("utf-8"))
        for _event, element in parser.read_events():
            collapse(element)
    parser.close()
    for _event, element in parser.read_events():
        collapse(element)
    if last is None:
        return FlatFiling(text="", paragraphs=())
    return FlatFiling(
        text=_WHITESPACE.sub(" ", last.text or "").strip(), paragraphs=tuple(paragraphs)
    )


def flatten_html_to_text(html: str) -> str:
    """HTML → plain text with whitespace normalized."""
    return parse_filing_html(html).text


def flatten_html_to_paragraphs(html: str) -> list[str]:
    """HTML → ordered list of paragraphs, preserving block boundaries."""
    return list(parse_filing_html(html).paragraphs)


# Filings parsed recently, by content. A report reads the latest 10-K from
# two tools and the prior one from one; four entries cover a report with
# room for the next. An entry is the text and paragraphs, not the HTML:
# 5.3 MB for JPM, the largest we've seen.
_FLAT_CACHE_SIZE = 4
_FLAT_CACHE: OrderedDict[tuple[int, int], FlatFiling] = OrderedDict()
# The 10-K tools' CPU work (parses and the risk paragraph diff) runs on
# this one thread, so one piece at a time: two big filings parsed side by
# side would double the peak memory this exists to bound, and pure-Python
# work gains nothing from a second thread anyway (the GIL). Work waiting
# its turn waits here, not on a thread of the default pool (five on a
# one-CPU machine, shared by every ``asyncio.to_thread``). The cache is
# only touched from this thread.
_TEN_K_EXECUTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix="ten-k")


async def on_ten_k_thread(fn: Callable[..., _T], *args: Any) -> _T:
    return await asyncio.get_running_loop().run_in_executor(_TEN_K_EXECUTOR, fn, *args)


def _flat_filing_blocking(html: str) -> FlatFiling:
    key = (len(html), hash(html))
    cached = _FLAT_CACHE.get(key)
    if cached is not None:
        _FLAT_CACHE.move_to_end(key)
        return cached
    flat = parse_filing_html(html)
    _FLAT_CACHE[key] = flat
    if len(_FLAT_CACHE) > _FLAT_CACHE_SIZE:
        _FLAT_CACHE.popitem(last=False)
    return flat


async def flat_filing(html: str) -> FlatFiling:
    """Parse a 10-K once, off the event loop."""
    return await on_ten_k_thread(_flat_filing_blocking, html)


def _check_section_id(section_id: str) -> None:
    if section_id not in _SECTION_ANCHORS:
        raise ValueError(
            f"Unsupported section_id {section_id!r}. "
            f"Supported: {sorted(_SECTION_ANCHORS)}"
        )


def extract_section(html: str, *, section_id: str) -> str | None:
    """
    Pure HTML → section-text extractor. Returns None on:

    - Unsupported ``section_id`` raises ``ValueError`` (programming error).
    - No anchor match found in the flattened text.
    - Longest match is below the 500-char sanity threshold.
    """
    _check_section_id(section_id)
    return section_text(flatten_html_to_text(html), section_id=section_id)


def section_text(text: str, *, section_id: str) -> str | None:
    """``extract_section`` over text that's already flattened."""
    _check_section_id(section_id)
    if not text:
        return None

    start_pat, end_pats = _SECTION_ANCHORS[section_id]

    # Collect every start match and every end match, then pick the
    # (start, end) pair that produces the longest text between them.
    # The "longest" heuristic naturally skips TOC entries (short) and
    # picks the real section (long).
    best_text: str | None = None
    starts = [m.start() for m in start_pat.finditer(text)]
    if not starts:
        return None

    for start in starts:
        # Find the earliest end-anchor that occurs after this start.
        end_positions = [
            m.start()
            for end_pat in end_pats
            for m in end_pat.finditer(text)
            if m.start() > start
        ]
        if not end_positions:
            continue
        end = min(end_positions)
        candidate = text[start:end].strip()
        if best_text is None or len(candidate) > len(best_text):
            best_text = candidate

    if best_text is None or len(best_text) < _MIN_SECTION_CHARS:
        return None
    return best_text


def extract_section_paragraphs(html: str, *, section_id: str) -> list[str] | None:
    """Paragraph-aware twin of ``extract_section``.

    Returns the section's content paragraphs (heading paragraphs
    excluded) using the same anchor regexes and the same "longest
    candidate wins" heuristic as ``extract_section`` — but operating
    over the paragraph list from ``flatten_html_to_paragraphs`` rather
    than the flat text. Returns None on the same conditions: no anchor
    match, or total content below ``_MIN_SECTION_CHARS``.
    """
    _check_section_id(section_id)
    return section_paragraphs(
        flatten_html_to_paragraphs(html), section_id=section_id
    )


def section_paragraphs(
    paragraphs: list[str] | tuple[str, ...], *, section_id: str
) -> list[str] | None:
    """``extract_section_paragraphs`` over paragraphs already split."""
    _check_section_id(section_id)
    if not paragraphs:
        return None

    start_pat, end_pats = _SECTION_ANCHORS[section_id]
    start_indices = [i for i, p in enumerate(paragraphs) if start_pat.search(p)]
    if not start_indices:
        return None

    best: list[str] | None = None
    best_chars = 0
    for start_idx in start_indices:
        end_indices = [
            i
            for i, p in enumerate(paragraphs)
            if i > start_idx and any(end_pat.search(p) for end_pat in end_pats)
        ]
        if not end_indices:
            continue
        end_idx = min(end_indices)
        # Strip the heading paragraph itself (start_idx) and the next
        # section's heading (end_idx) — keep only content in between.
        candidate = list(paragraphs[start_idx + 1 : end_idx])
        chars = sum(len(p) for p in candidate)
        if chars > best_chars:
            best = candidate
            best_chars = chars

    if best is None or best_chars < _MIN_SECTION_CHARS:
        return None
    return best
