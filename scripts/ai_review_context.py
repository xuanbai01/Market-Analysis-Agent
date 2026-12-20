"""
The code a part of the AI review leans on (scripts/ai_review.py).

Of the review's findings that didn't hold on #146-#158, 31% rested on
code outside the diff: a helper's guard, the server's types, a schema
default, the file's own imports (#159's plan, step 3). So each part also
gets, within CONTEXT_CHARS:
- **the changed files' imports**, whole;
- **the definitions its added lines use**: names imported from the repo
  (Python by `ast`, TypeScript by its declaration lines), names reached
  through a module alias (`tj.summarize`), and same-file helpers outside
  the diff, each cut at MAX_DEFINITION_LINES;
- **the types those name** (a capitalised name: a model, a schema, a
  constant), one level down in the same module.

Test files add none: wrong findings came from source the diff leaned on.
In budget order: imports, the definitions used, the types they name, then
same-file helpers. A definition the part's diff already shows isn't repeated.

And the review's shared prefix gets the library versions (library_versions),
since its idea of a library can be older than the one in use.

Standard library only, like the script.
"""
from __future__ import annotations

import ast
import json
import posixpath
import re
from collections.abc import Callable
from dataclasses import dataclass

from ai_review_shards import FileDiff, is_test

CONTEXT_CHARS = 12_000
MAX_DEFINITION_LINES = 40
_LEAD_COMMENT_LINES = 6

_WORD = re.compile(r"[A-Za-z_$][\w$]*")
_ATTR = re.compile(r"\b([A-Za-z_]\w*)\.([A-Za-z_]\w*)")
_TS_IMPORT = re.compile(
    r"^import\s+(?:type\s+)?(?:([A-Za-z_$][\w$]*)\s*,?\s*)?(?:\{([^}]*)\})?\s*from\s+[\"']([^\"']+)[\"'];?",
    re.M | re.S,
)
_TS_DECL = re.compile(
    r"^(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?"
    r"(?:function\*?|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)"
)
_TS_STRING = re.compile(r"\"(?:\\.|[^\"\\])*\"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`")
_TS_SUFFIXES = (".ts", ".tsx")


# Budget order: what a finding most often got wrong comes first.
IMPORTS, USED, TYPE, OWN = range(4)
_TYPE_NAME = re.compile(r"^[A-Z]")


@dataclass(frozen=True)
class Snippet:
    path: str
    title: str  # "imports" or the name defined
    text: str
    rank: int


def added_lines(diff: str) -> list[str]:
    return [line[1:] for line in diff.splitlines() if line.startswith("+") and not line.startswith("+++")]


def _cut(lines: list[str]) -> str:
    if len(lines) > MAX_DEFINITION_LINES:
        lines = [*lines[:MAX_DEFINITION_LINES], "… (cut)"]
    return "\n".join(lines)


# ── Python ───────────────────────────────────────────────────────────


def _py_tree(text: str) -> ast.Module | None:
    try:
        return ast.parse(text)
    except (SyntaxError, ValueError):
        return None


def _py_definitions(text: str) -> dict[str, str]:
    """Top-level functions, classes and assigned names, each as its source."""
    tree = _py_tree(text)
    if tree is None:
        return {}
    lines = text.splitlines()
    out: dict[str, str] = {}
    for node in tree.body:
        name = None
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
            name = node.name
        elif isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
            name = node.targets[0].id
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            name = node.target.id
        if name and name not in out:
            first = min([node.lineno, *(d.lineno for d in getattr(node, "decorator_list", []))])
            out[name] = _cut(lines[first - 1 : node.end_lineno])
    return out


def _py_module(module: str, read: Callable[[str], str]) -> str | None:
    base = module.replace(".", "/")
    return next((p for p in (f"{base}.py", f"{base}/__init__.py") if read(p)), None)


def _py_imports(text: str, read: Callable[[str], str]) -> tuple[list[str], dict[str, tuple[str, str | None]]]:
    """(the import lines, each local name -> (the repo file it comes from, the
    name there, or None when the local name is the module itself))."""
    tree = _py_tree(text)
    if tree is None:
        return [], {}
    lines = text.splitlines()
    shown: list[str] = []
    names: dict[str, tuple[str, str | None]] = {}
    for node in tree.body:
        if isinstance(node, ast.Import):
            shown += lines[node.lineno - 1 : node.end_lineno]
            for alias in node.names:
                path = _py_module(alias.name, read)
                if path:
                    names[alias.asname or alias.name.split(".")[0]] = (path, None)
        elif isinstance(node, ast.ImportFrom) and node.module and node.level == 0:
            shown += lines[node.lineno - 1 : node.end_lineno]
            for alias in node.names:
                as_module = _py_module(f"{node.module}.{alias.name}", read)
                if as_module:
                    names[alias.asname or alias.name] = (as_module, None)
                elif path := _py_module(node.module, read):
                    names[alias.asname or alias.name] = (path, alias.name)
    return shown, names


def _first_line(definition: str) -> str:
    """A Python definition's first line (its decorator or its def)."""
    return definition.splitlines()[0].strip() if definition else ""


def _types_named(defs: dict[str, str], used: list[str]) -> list[str]:
    """The capitalised names the used definitions mention that the same module defines."""
    named = set(_WORD.findall("\n".join(defs[n] for n in used))) - set(used)
    return sorted(n for n in named & defs.keys() if _TYPE_NAME.match(n))


def _python_snippets(path: str, shown: str, read: Callable[[str], str], diff: str) -> list[Snippet]:
    head = read(path)
    if not head:
        return []
    added = added_lines(diff)
    words = set(_WORD.findall("\n".join(added)))
    attrs = set(_ATTR.findall("\n".join(added)))
    lines, imported = _py_imports(head, read)
    found: list[Snippet] = [Snippet(path, "imports", "\n".join(lines), IMPORTS)] if lines else []
    for local, (source, name) in imported.items():
        wanted = {attr for obj, attr in attrs if obj == local} if name is None else ({name} if local in words else set())
        if not wanted:
            continue
        defs = _py_definitions(read(source))
        used = [n for n in sorted(wanted) if n in defs and _first_line(defs[n]) not in shown]
        found += [Snippet(source, n, defs[n], USED) for n in used]
        found += [Snippet(source, n, defs[n], TYPE) for n in _types_named(defs, used) if _first_line(defs[n]) not in shown]
    own = _py_definitions(head)
    found += [Snippet(path, n, own[n], OWN) for n in sorted(words & own.keys()) if _first_line(own[n]) not in shown]
    return found


# ── TypeScript ───────────────────────────────────────────────────────


def _ts_resolve(path: str, spec: str, read: Callable[[str], str]) -> str | None:
    if not spec.startswith("."):
        return None  # a package, not the repo
    base = posixpath.normpath(posixpath.join(posixpath.dirname(path), spec))
    return next((p for p in (base, *(base + s for s in _TS_SUFFIXES), *(f"{base}/index{s}" for s in _TS_SUFFIXES))
                 if p.endswith(_TS_SUFFIXES) and read(p)), None)


def _ts_block(lines: list[str], start: int) -> list[str]:
    """A declaration from its line to its end: brackets balanced at a statement's end."""
    depth = 0
    block: list[str] = []
    for line in lines[start:]:
        block.append(line)
        code = _TS_STRING.sub('""', line).split("//")[0].rstrip()
        depth += sum(code.count(c) for c in "{([") - sum(code.count(c) for c in "})]")
        if depth <= 0 and not code.endswith(("=", "=>", "{", "(", "[", ",", "|", "&", "?", ":")):
            break
    return block


def _ts_definitions(text: str) -> dict[str, str]:
    """Top-level declarations, each with its leading doc comment."""
    lines = text.splitlines()
    out: dict[str, str] = {}
    for i, line in enumerate(lines):
        m = _TS_DECL.match(line)
        if not m or m.group(1) in out:
            continue
        lead = i
        while lead > 0 and i - lead < _LEAD_COMMENT_LINES and lines[lead - 1].lstrip().startswith(("/**", "*", "//")):
            lead -= 1
        out[m.group(1)] = _cut(lines[lead:i] + _ts_block(lines, i))
    return out


def _typescript_snippets(path: str, shown: str, read: Callable[[str], str], diff: str) -> list[Snippet]:
    head = read(path)
    if not head:
        return []
    words = set(_WORD.findall("\n".join(added_lines(diff))))
    imports = list(_TS_IMPORT.finditer(head))
    found: list[Snippet] = [Snippet(path, "imports", "\n".join(m.group(0) for m in imports), IMPORTS)] if imports else []
    for m in imports:
        source = _ts_resolve(path, m.group(3), read)
        if not source:
            continue
        wanted = {}
        if m.group(1):
            wanted[m.group(1)] = m.group(1)
        for part in (m.group(2) or "").split(","):
            part = re.sub(r"^\s*type\s+", "", part).strip()
            if part:
                original, _, local = part.partition(" as ")
                wanted[(local or original).strip()] = original.strip()
        defs = _ts_definitions(read(source))
        used = [o for local, o in wanted.items() if local in words and o in defs and _declaration_line(defs[o]) not in shown]
        found += [Snippet(source, n, defs[n], USED) for n in used]
        found += [Snippet(source, n, defs[n], TYPE) for n in _types_named(defs, used) if _declaration_line(defs[n]) not in shown]
    own = _ts_definitions(head)
    found += [Snippet(path, n, own[n], OWN) for n in sorted(words & own.keys()) if _declaration_line(own[n]) not in shown]
    return found


def _declaration_line(definition: str) -> str:
    """A definition's own declaration line, past its doc comment."""
    return next((line.strip() for line in definition.splitlines() if _TS_DECL.match(line)), "")


# ── the part ─────────────────────────────────────────────────────────


def _fence(path: str) -> str:
    return "python" if path.endswith(".py") else "ts"


def part_context(part: list[FileDiff], read: Callable[[str], str]) -> str:
    """The context for one part: its files' imports first, then the
    definitions their added lines use, within CONTEXT_CHARS. Empty when
    there's nothing to add."""
    shown = "".join(f.text for f in part)
    snippets: list[Snippet] = []
    for f in part:
        if is_test(f.path):
            continue
        if f.path.endswith(".py"):
            snippets += _python_snippets(f.path, shown, read, f.text)
        elif f.path.endswith(_TS_SUFFIXES):
            snippets += _typescript_snippets(f.path, shown, read, f.text)
    snippets.sort(key=lambda s: s.rank)  # stable: within a rank, in the order found
    seen: set[tuple[str, str]] = set()
    blocks: list[str] = []
    used = 0
    left_out = 0
    for s in snippets:
        if (s.path, s.title) in seen or not s.text.strip():
            continue
        seen.add((s.path, s.title))
        title = f"`{s.path}` imports:" if s.title == "imports" else f"`{s.path}` · `{s.title}`:"
        block = f"{title}\n```{_fence(s.path)}\n{s.text}\n```"
        if used + len(block) > CONTEXT_CHARS:
            left_out += 1
            continue
        blocks.append(block)
        used += len(block)
    if not blocks:
        return ""
    note = f"\n\n({left_out} more left out: over the budget)" if left_out else ""
    return ("## Code this part uses, from the rest of the repo\n\n"
            "For checking your findings against, not for review: the changed files' imports, and the definitions "
            "their added lines use.\n\n" + "\n\n".join(blocks) + note + "\n")


def library_versions(read: Callable[[str], str]) -> str:
    """The pinned backend libraries and the frontend's packages, one line each side."""
    backend = re.findall(r'"([A-Za-z0-9_.\-]+)(?:\[[^\]]*\])?==([^"]+)"', read("pyproject.toml"))
    frontend: list[str] = []
    try:
        package = json.loads(read("frontend/package.json") or "{}")
    except json.JSONDecodeError:
        package = {}
    for group in ("dependencies", "devDependencies"):
        frontend += [f"{name} {version}" for name, version in sorted((package.get(group) or {}).items())]
    lines = []
    if backend:
        lines.append("Backend: " + ", ".join(f"{name} {version}" for name, version in backend))
    if frontend:
        lines.append("Frontend: " + ", ".join(frontend))
    return "\n".join(lines)
