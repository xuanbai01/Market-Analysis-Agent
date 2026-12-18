"""The IV snapshot's Fly trigger (scripts/snapshot_trigger.sh; ADR 0008,
amended 2026-12): it calls the run in its three evening hours only, never
prints the secret, and always exits 0, so a scheduled machine doesn't
restart into a loop. curl is faked; the clock is TRIGGER_CLOCK."""
from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "snapshot_trigger.sh"
SH = shutil.which("sh")
SECRET = "s3cret-for-the-trigger-test"
URL = "https://api.test"

pytestmark = pytest.mark.skipif(SH is None, reason="needs a POSIX sh")


def _run(tmp_path: Path, clock: str, curl_exit: int = 0, **env: str) -> tuple[subprocess.CompletedProcess[str], list[str]]:
    calls = tmp_path / "calls"
    fake = tmp_path / "curl"
    fake.write_text(
        '#!/bin/sh\nprintf "%s\\n" "$@" >> "$CALLS"\necho \'{"status": "ok"}\'\nexit ' + str(curl_exit) + "\n",
        newline="\n",
    )
    fake.chmod(0o755)
    inherited = {k: v for k, v in os.environ.items() if k not in {"ANY_HOUR", "CURL_HOME", "TRIGGER_CLOCK"}}
    environment = {
        **inherited,
        "PATH": f"{tmp_path}{os.pathsep}{os.environ['PATH']}",
        "CALLS": str(calls),
        "TRIGGER_CLOCK": clock,
        "API_BASE_URL": URL,
        "BACKEND_SHARED_SECRET": SECRET,
        **env,
    }
    result = subprocess.run([SH, str(SCRIPT)], env=environment, capture_output=True, text=True, timeout=30)
    return result, calls.read_text().splitlines() if calls.exists() else []


def test_the_script_has_unix_line_endings() -> None:
    """A CRLF copy (a Windows checkout) breaks sh on the machine."""
    assert b"\r" not in SCRIPT.read_bytes()


# "HH D": the UTC hour and the ISO weekday (1 Monday ... 7 Sunday).
@pytest.mark.parametrize("clock", ["22 1", "22 5", "00 2", "00 6", "02 2", "02 6"])
def test_calls_the_run_in_its_evening_hours(tmp_path: Path, clock: str) -> None:
    result, calls = _run(tmp_path, clock)
    assert result.returncode == 0
    assert "-X" in calls and "POST" in calls
    assert f"Authorization: Bearer {SECRET}" in calls
    assert f"{URL}/v1/options/snapshots" in calls
    assert calls[calls.index("--proto") + 1] == "=https"  # never the secret in plain HTTP


@pytest.mark.parametrize(
    "clock",
    [
        "22 6",  # Saturday evening
        "22 7",  # Sunday evening
        "00 1",  # Sunday night, Monday 00 UTC
        "02 7",  # Saturday night
        "23 3",  # between its hours
        "01 3",
        "03 3",  # past them: Yahoo's bids are about to go
        "15 3",  # the session
    ],
)
def test_stays_quiet_at_any_other_hour(tmp_path: Path, clock: str) -> None:
    result, calls = _run(tmp_path, clock)
    assert result.returncode == 0
    assert calls == []
    assert "not due" in result.stdout


@pytest.mark.parametrize("clock", ["22", "", "22 %u", "2 3", "22 8", "xx 3"])
def test_a_clock_it_cannot_read_is_named_and_calls_nothing(tmp_path: Path, clock: str) -> None:
    """DeepSeek on #144: a date that printed %u literally, or a bad
    TRIGGER_CLOCK, should say so in the log, not raise a shell error."""
    result, calls = _run(tmp_path, clock, ANY_HOUR="")
    assert result.returncode == 0
    assert calls == []
    assert "can't read the clock" in result.stdout
    assert result.stderr == ""


def test_a_trailing_slash_on_the_address_is_dropped(tmp_path: Path) -> None:
    """DeepSeek on #144: `https://host/` would post to `//v1/...`."""
    _result, calls = _run(tmp_path, "22 1", API_BASE_URL=f"{URL}/")
    assert f"{URL}/v1/options/snapshots" in calls


def test_any_hour_forces_a_call_for_the_first_check(tmp_path: Path) -> None:
    _result, calls = _run(tmp_path, "15 3", ANY_HOUR="1")
    assert f"{URL}/v1/options/snapshots" in calls


def test_a_failed_call_is_logged_and_exits_cleanly(tmp_path: Path) -> None:
    result, calls = _run(tmp_path, "22 1", curl_exit=7)
    assert calls
    assert result.returncode == 0
    assert "failed" in result.stdout


@pytest.mark.parametrize("missing", ["API_BASE_URL", "BACKEND_SHARED_SECRET"])
def test_missing_configuration_is_named_and_calls_nothing(tmp_path: Path, missing: str) -> None:
    result, calls = _run(tmp_path, "22 1", **{missing: ""})
    assert result.returncode == 0
    assert calls == []
    assert missing in result.stdout


def test_the_secret_is_never_printed(tmp_path: Path) -> None:
    for clock, curl_exit in (("22 1", 0), ("22 1", 7), ("15 3", 0)):
        result, calls = _run(tmp_path, clock, curl_exit=curl_exit)
        assert SECRET not in result.stdout + result.stderr
        # The real curl would print the request's headers, the secret included,
        # or send them to a host that isn't the API's.
        assert not {
            "-v", "--verbose", "--trace", "--trace-ascii", "-i", "--include", "--libcurl",
            "-k", "--insecure", "-L", "--location", "--location-trusted",
        } & set(calls)
        if calls:
            assert calls[0] == "-q"  # before anything else, or curl reads .curlrc
