"""
The production image installs requirements.txt, uv.lock's export with every
package pinned and hashed, so production runs exactly what CI tests.

Until 2026-12 the Dockerfile kept its own list of the direct pins, and pip
picked every sub-library when the image was built. That list drifted twice
(``lxml`` and ``openai`` were missing from it; tasks/lessons.md), and on
2026-12-19 production differed from the lock on 34 of its 65 packages,
``python-dateutil`` by a major version: CI tested one set of libraries and
production ran another, and the lock's Dependabot alerts didn't describe
what was live. These tests fail CI when the export and the lock differ.
Regenerate it with::

    uv export --frozen --no-dev --no-emit-project --format requirements-txt -o requirements.txt
"""
from __future__ import annotations

import re
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PROJECT = "market-agent"
EXPORT = "uv export --frozen --no-dev --no-emit-project --format requirements-txt -o requirements.txt"

# "name==1.2.3" or "name[extra]==1.2.3", then an optional "; marker".
_PIN_RE = re.compile(r"^([A-Za-z0-9_.\-]+)(?:\[[^\]]*\])?==([^\s;\\]+)")


def _name(raw: str) -> str:
    return re.sub(r"[-_.]+", "-", raw).lower()


def _pyproject_pins() -> dict[str, str]:
    deps = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]["dependencies"]
    pins: dict[str, str] = {}
    for dep in deps:
        match = _PIN_RE.match(dep)
        assert match, f"runtime dependency {dep!r} must be pinned with =="
        pins[_name(match.group(1))] = match.group(2)
    return pins


def _dev_names() -> set[str]:
    dev = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["tool"]["uv"]["dev-dependencies"]
    return {_name(_PIN_RE.match(dep).group(1)) for dep in dev}  # type: ignore[union-attr]


def _lock_versions() -> dict[str, set[str]]:
    """Each package's versions in the lock: some have one per Python range."""
    versions: dict[str, set[str]] = {}
    for package in tomllib.loads((ROOT / "uv.lock").read_text(encoding="utf-8"))["package"]:
        versions.setdefault(_name(package["name"]), set()).add(package["version"])
    return versions


def _lock_runtime_closure() -> set[str]:
    """Every package the project's runtime dependencies pull in, per the
    lock, extras included and the dev group left out: what the image needs."""
    packages: dict[str, list[dict]] = {}
    for package in tomllib.loads((ROOT / "uv.lock").read_text(encoding="utf-8"))["package"]:
        packages.setdefault(_name(package["name"]), []).append(package)
    wanted = [(dep["name"], tuple(dep.get("extra", []))) for dep in packages[PROJECT][0].get("dependencies", [])]
    seen: set[tuple[str, str | None]] = set()
    while wanted:
        raw, extras = wanted.pop()
        name = _name(raw)
        for key in [(name, None), *((name, extra) for extra in extras)]:
            if key in seen:
                continue
            seen.add(key)
            for package in packages[name]:
                deps = package.get("dependencies", []) if key[1] is None else package.get("optional-dependencies", {}).get(key[1], [])
                wanted += [(dep["name"], tuple(dep.get("extra", []))) for dep in deps]
    return {name for name, _ in seen}


def _requirements() -> dict[str, list[tuple[str, int]]]:
    """Each pinned package's (version, hash count), in requirements.txt."""
    found: dict[str, list[tuple[str, int]]] = {}
    current: list[tuple[str, int]] | None = None
    for line in (ROOT / "requirements.txt").read_text(encoding="utf-8").splitlines():
        match = _PIN_RE.match(line)
        if match:
            current = found.setdefault(_name(match.group(1)), [])
            current.append((match.group(2), 0))
        elif line.strip().startswith("--hash=sha256:") and current:
            version, hashes = current[-1]
            current[-1] = (version, hashes + 1)
    return found


def test_the_image_installs_the_lock_export_and_nothing_else() -> None:
    dockerfile = (ROOT / "Dockerfile").read_text(encoding="utf-8")
    assert "COPY requirements.txt ./" in dockerfile
    assert "pip install --no-cache-dir --require-hashes -r requirements.txt" in dockerfile
    # No package pinned in the Dockerfile itself, outside the export.
    assert not re.search(r"^\s*[A-Za-z0-9_.\-]+(\[[^\]]*\])?==", dockerfile, re.M)


def test_the_export_pins_the_locks_versions() -> None:
    lock = _lock_versions()
    requirements = _requirements()
    assert requirements, "requirements.txt pins nothing"
    stale = {
        name: [version for version, _ in pins]
        for name, pins in requirements.items()
        if not {version for version, _ in pins} <= lock.get(name, set())
    }
    assert not stale, f"requirements.txt doesn't match uv.lock for {stale}: run `{EXPORT}`"


def test_the_export_is_exactly_what_the_runtime_dependencies_pull_in() -> None:
    """Not a package more (a dev tool or its dependencies) or less (a dropped
    sub-library): the same set as the lock's runtime tree."""
    exported, needed = set(_requirements()), _lock_runtime_closure()
    assert exported == needed, (
        f"requirements.txt lacks {sorted(needed - exported)} and has extra {sorted(exported - needed)}: run `{EXPORT}`"
    )


def test_the_export_holds_every_runtime_dependency_at_its_pin() -> None:
    requirements = _requirements()
    missing = {
        name: pin
        for name, pin in _pyproject_pins().items()
        if pin not in {version for version, _ in requirements.get(name, [])}
    }
    assert not missing, f"requirements.txt lacks {missing}: run `{EXPORT}`"


def test_the_export_leaves_out_the_dev_tools() -> None:
    assert not _dev_names() & set(_requirements())


def test_every_pinned_package_carries_a_hash() -> None:
    unhashed = [name for name, pins in _requirements().items() if any(hashes == 0 for _, hashes in pins)]
    assert not unhashed
