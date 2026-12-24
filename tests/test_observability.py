import logging

import pytest

from app.core.observability import log_external_call


def test_success_emits_single_ok_record(caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.INFO, logger="app.external"):
        with log_external_call("test.service", {"symbol": "NVDA"}) as call:
            call.record_output({"bar_count": 3})

    records = [r for r in caplog.records if r.name == "app.external"]
    assert len(records) == 1
    r = records[0]
    assert r.message == "external_call"
    assert r.service_id == "test.service"
    assert r.input_summary == {"symbol": "NVDA"}
    assert r.output_summary == {"bar_count": 3}
    assert r.outcome == "ok"
    assert isinstance(r.latency_ms, float)
    assert r.latency_ms >= 0
    assert r.timestamp  # ISO 8601 string


def test_exception_emits_error_record_and_reraises(caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level(logging.ERROR, logger="app.external"):
        with pytest.raises(RuntimeError, match="boom"):
            with log_external_call("test.service", {"symbol": "NVDA"}):
                raise RuntimeError("boom")

    error_records = [
        r for r in caplog.records if r.name == "app.external" and r.levelno >= logging.ERROR
    ]
    assert len(error_records) == 1
    r = error_records[0]
    assert r.outcome == "error"
    assert r.exception_class == "RuntimeError"
    assert r.service_id == "test.service"
    assert isinstance(r.latency_ms, float)


def test_output_summary_defaults_to_empty_if_not_recorded(
    caplog: pytest.LogCaptureFixture,
) -> None:
    with caplog.at_level(logging.INFO, logger="app.external"):
        with log_external_call("test.service"):
            pass  # caller never calls record_output

    records = [r for r in caplog.records if r.name == "app.external"]
    assert len(records) == 1
    assert records[0].input_summary == {}
    assert records[0].output_summary == {}


def test_latency_reflects_block_duration(caplog: pytest.LogCaptureFixture) -> None:
    import time

    with caplog.at_level(logging.INFO, logger="app.external"):
        with log_external_call("test.service"):
            time.sleep(0.02)

    r = [r for r in caplog.records if r.name == "app.external"][0]
    # Give generous slack for sleep granularity on Windows CI.
    assert r.latency_ms >= 10, f"expected >=10ms, got {r.latency_ms}"


# ── Reaching the process log (what `fly logs` shows) ───────────────────


def test_an_external_call_reaches_the_log_with_its_fields() -> None:
    """2026-11-14: nothing set up the app's loggers, so these INFO records
    (each tool's latency) were dropped, and a RIVN build that took minutes
    on Fly left no trace of where the time went."""
    import io

    from app.core.logging import configure_logging

    stream = io.StringIO()
    configure_logging(stream)
    try:
        with log_external_call("sec.ten_k_risks_diff", {"symbol": "RIVN"}) as call:
            call.record_output({"added_count": 117})
    finally:
        configure_logging()

    line = stream.getvalue()
    assert "INFO app.external: external_call service_id=sec.ten_k_risks_diff" in line
    assert "outcome=ok latency_ms=" in line
    assert "input_summary={'symbol': 'RIVN'}" in line
    assert "output_summary={'added_count': 117}" in line


def test_a_failed_external_call_reaches_the_log_with_its_traceback() -> None:
    import io

    from app.core.logging import configure_logging

    stream = io.StringIO()
    configure_logging(stream)
    try:
        with pytest.raises(RuntimeError):
            with log_external_call("deepseek.structured_call"):
                raise RuntimeError("boom")
    finally:
        configure_logging()

    text = stream.getvalue()
    assert "ERROR app.external: external_call service_id=deepseek.structured_call" in text
    assert "outcome=error" in text and "exception_class=RuntimeError" in text
    assert "Traceback" in text and "RuntimeError: boom" in text


def test_configuring_twice_does_not_print_twice() -> None:
    import io

    from app.core.logging import configure_logging

    stream = io.StringIO()
    configure_logging(stream)
    configure_logging(stream)
    try:
        with log_external_call("test.service"):
            pass
    finally:
        configure_logging()

    assert stream.getvalue().count("external_call") == 1


def test_an_api_key_in_a_failed_calls_url_is_not_printed() -> None:
    """NewsAPI and FRED take their keys in the query string, and httpx puts
    the whole URL in an HTTPStatusError's message, which the traceback of a
    failed external call prints."""
    import io

    import httpx

    from app.core.logging import configure_logging

    request = httpx.Request(
        "GET",
        "https://newsapi.org/v2/everything",
        params={"q": "RIVN", "apiKey": "news-secret-1", "api_key": "fred-secret-2"},
    )
    stream = io.StringIO()
    configure_logging(stream)
    try:
        with pytest.raises(httpx.HTTPStatusError):
            with log_external_call("newsapi.everything"):
                httpx.Response(401, request=request).raise_for_status()
    finally:
        configure_logging()

    text = stream.getvalue()
    assert "HTTPStatusError" in text and "newsapi.org/v2/everything?q=RIVN" in text
    assert "news-secret-1" not in text and "fred-secret-2" not in text
    assert "apiKey=[REDACTED]" in text and "api_key=[REDACTED]" in text


def test_a_bearer_token_quoted_in_an_error_is_masked() -> None:
    """h11 quotes an illegal header's value ("Bearer <token>") in its
    message, which a failed external call's traceback prints."""
    import io

    from app.core.logging import configure_logging

    stream = io.StringIO()
    configure_logging(stream)
    try:
        with pytest.raises(ValueError):
            with log_external_call("tastytrade.quotes"):
                raise ValueError("Illegal header value b'Bearer at-SECRET.part2\\n'")
    finally:
        configure_logging()

    text = stream.getvalue()
    assert "at-SECRET.part2" not in text
    assert "Bearer [REDACTED]" in text


_FRESH_APP = """
import logging
import app.main
from app.core.observability import log_external_call
with log_external_call("sec.ten_k_risks_diff", {"symbol": "RIVN"}):
    pass
print(logging.getLogger("httpx").isEnabledFor(logging.INFO))
"""


def test_a_fresh_app_prints_each_external_call_once() -> None:
    """In a new interpreter, as uvicorn loads it. Here conftest has already
    imported app.main and earlier tests leave a handler on ``app``, so only
    a fresh process shows that importing the app sets up the log. Once: a
    root handler from anything the app imports would print it twice. And
    httpx stays below INFO, where it logs request URLs."""
    import subprocess
    import sys
    from pathlib import Path

    result = subprocess.run(
        [sys.executable, "-c", _FRESH_APP],
        capture_output=True,
        text=True,
        cwd=Path(__file__).resolve().parents[1],
        timeout=120,
        check=True,
    )

    assert result.stderr.count("external_call service_id=sec.ten_k_risks_diff") == 1
    assert result.stdout.strip() == "False"


def test_yfinance_s_own_lines_keep_their_level_and_lose_their_text(caplog: pytest.LogCaptureFixture) -> None:
    """yfinance names the ticker, and the dates asked for, when Yahoo fails,
    and it's asked about the owner's holdings and trades (held_to_expiry, the
    positions page). Its lines go to stderr through Python's last resort."""
    import logging

    from app.core.logging import configure_logging

    configure_logging()
    configure_logging()  # one filter, however often it's set up
    yf_logger = logging.getLogger("yfinance")
    with caplog.at_level(logging.WARNING, logger="yfinance"):
        yf_logger.error("$%s: possibly delisted; no price data found (1d %s -> %s)", "ZZQQA", "2021-03-04", "2026-12-20")
        try:
            raise ValueError("Failed to get ticker 'ZZQQA'")
        except ValueError:
            yf_logger.exception("Failed to get ticker 'ZZQQA' reason: boom")
    records = [r for r in caplog.records if r.name == "yfinance"]
    assert [r.levelname for r in records] == ["ERROR", "ERROR"]
    for record in records:
        text = record.getMessage() + str(record.exc_info) + str(record.exc_text)
        assert "ZZQQA" not in text and "2021-03-04" not in text
        assert "withheld" in record.getMessage()
    assert len([f for f in yf_logger.filters if type(f).__name__ == "_Withheld"]) == 1


_FRESH_ACCESS = """
import io, logging, logging.config, sys
from uvicorn.config import LOGGING_CONFIG
logging.config.dictConfig(LOGGING_CONFIG)  # uvicorn sets up its loggers, then loads the app
import app.main  # noqa: F401
access = logging.getLogger("uvicorn.access")
line = '%s - "%s %s HTTP/%s" %d'
access.info(line, ("10.0.0.1", 5000), "GET", "/v1/owner/screener?symbols=NVDA%2CZZQQ", "1.1", 200)
access.info(line, ("10.0.0.1", 5000), "GET", "/v1/owner/options/ZZQQ/history", "1.1", 200)
access.info(line, ("10.0.0.1", 5000), "GET", "/v1/options/ZZQQ?track=false", "1.1", 200)
access.info(line, ("10.0.0.1", 5000), "GET", "/v1/options/SPY", "1.1", 200)
"""


def test_the_access_log_names_no_watchlist_or_holding() -> None:
    """uvicorn's access line printed each request's path and query to fly
    logs: the screener's query is the owner's watchlist, an owner route's
    path a ticker of theirs, and an untracked options read (the positions
    page's holdings) one they hold. The query goes, and those tickers are
    masked; a tracked options-page view keeps its ticker. As uvicorn loads
    the app, in a fresh process (the screener's security review)."""
    import subprocess
    import sys
    from pathlib import Path

    result = subprocess.run(
        [sys.executable, "-c", _FRESH_ACCESS],
        capture_output=True,
        text=True,
        cwd=Path(__file__).resolve().parents[1],
        timeout=120,
        check=True,
    )
    printed = result.stdout + result.stderr
    assert "ZZQQ" not in printed and "NVDA" not in printed and "symbols" not in printed
    assert '"GET /v1/owner/screener HTTP/1.1" 200' in printed
    assert '"GET /v1/owner/options/***/history HTTP/1.1" 200' in printed
    assert '"GET /v1/options/*** HTTP/1.1" 200' in printed
    assert '"GET /v1/options/SPY HTTP/1.1" 200' in printed
