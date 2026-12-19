import base64
import binascii
import re
from typing import Literal

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

OWNER_KEY_MIN_LENGTH = 32
VAULT_KEY_BYTES = 32
# A ticker the options snapshot reads (options_snapshots.parse_symbols),
# upper-cased: a letter, then up to nine letters, digits, dots or dashes.
SNAPSHOT_TICKER = re.compile(r"[A-Z][A-Z0-9.\-]{0,9}")
# A rejected ticker entry short and plain enough to quote in the start-up
# error. Anything else may be another setting a broken .env line ran into.
_QUOTABLE_ENTRY = re.compile(r"[A-Za-z0-9.\-^/;: ]{1,16}")


class Settings(BaseSettings):
    APP_ENV: str = "dev"
    DATABASE_URL: str = "postgresql+asyncpg://postgres:postgres@localhost:5432/marketdb"
    TZ: str = "America/New_York"
    # Anthropic API key. Empty default so the app boots without it locally
    # (LLM-backed routes will 503 until set); production sets it via Fly
    # secrets. Never log this — `app.core.observability` redacts by default.
    ANTHROPIC_API_KEY: str = ""
    # LLM provider switch (ADR 0006): "anthropic" (Claude) or "deepseek".
    # Read at call time by ``app.services.llm``, so a restart with a new
    # value moves every LLM call (synth + both categorizers). A Literal
    # so a typo fails at boot instead of on the first report. Default
    # stays "anthropic" so a deploy without DeepSeek secrets is unchanged.
    LLM_PROVIDER: Literal["anthropic", "deepseek"] = "anthropic"
    # Optional per-tier model overrides. Empty → the provider default
    # (anthropic: claude-haiku-4-5 triage / claude-sonnet-4-6 synth;
    # deepseek: deepseek-flash for both). E.g. LLM_SYNTH_MODEL=claude-haiku-4-5
    # runs report synthesis on Haiku.
    LLM_TRIAGE_MODEL: str = ""
    LLM_SYNTH_MODEL: str = ""
    # DeepSeek API key + base URL (OpenAI-format API). Same contract as
    # ANTHROPIC_API_KEY: empty default, LLM routes 503 until it's set
    # (only matters when LLM_PROVIDER=deepseek). Never log this.
    DEEPSEEK_API_KEY: str = ""
    DEEPSEEK_BASE_URL: str = "https://api.deepseek.com"
    # NewsAPI key (https://newsapi.org). Free dev tier = 100 req/day, fine
    # for on-demand research. Empty default; the news-ingestion service
    # silently skips the NewsAPI provider when missing rather than 500ing.
    NEWSAPI_KEY: str = ""
    # SEC EDGAR fair-access compliance. SEC's policy
    # (https://www.sec.gov/os/accessing-edgar-data) requires every request
    # to carry a ``User-Agent`` declaring NAME + EMAIL. SEC's edge layer
    # rejects UAs that lack an email-shaped token (HTTP 403) and also
    # blocks several "obviously non-deliverable" domains including
    # ``users.noreply.github.com``.
    #
    # The default below uses an ``example.com`` placeholder that satisfies
    # SEC's parser and lets a fresh clone exercise EDGAR locally. It is
    # NOT spec-compliant — ``example.com`` is RFC 2606 reserved and
    # unmonitored. **Production deployments MUST override via the
    # ``EDGAR_USER_AGENT`` env var with a monitored address**, otherwise
    # SEC has no way to reach the operator if the client misbehaves and
    # may revoke access.
    EDGAR_USER_AGENT: str = "Market Analysis Agent admin@example.com"
    # On-disk cache for SEC filings. Filings are immutable (amendments get
    # new accession numbers), so the cache never invalidates — write on
    # miss, read on hit. Override per-test via tmp_path. Fly's filesystem
    # is ephemeral on auto-stop, so this still wins within a machine's
    # lifetime; switch to a Fly volume only when cross-restart hit-rate
    # measurably matters.
    EDGAR_CACHE_DIR: str = ".edgar_cache"
    # FRED API key (https://fred.stlouisfed.org/docs/api/api_key.html).
    # Free tier is 120 req/min, plenty for on-demand research. Optional —
    # when missing, fetch_macro silently emits metadata claims (sector,
    # series_list) with None-valued data claims rather than 500ing.
    # Mirrors the NEWSAPI_KEY graceful-degradation pattern.
    FRED_API_KEY: str = ""
    # Research-report cache window. The /v1/research/{symbol} endpoint
    # caches successful reports in ``research_reports``; subsequent
    # requests within this many hours re-serve the cached row instead
    # of paying for a fresh LLM round trip. Default 168 (7 days)
    # matches the natural refresh cadence of equity-research data:
    # quality / capital-allocation / 10-K-derived metrics change
    # quarterly or annually, and the price-anchored bits (valuation,
    # peer P/Es, 10Y yield) being a few days stale is fine for
    # long-term diligence. ``?refresh=true`` always bypasses the
    # cache. See ADR / 2.2b plan for the trade-off discussion.
    RESEARCH_CACHE_MAX_AGE_HOURS: int = 168
    # Per-IP rate limit on /v1/research/{symbol}. 3 reports/hour is the
    # default — covers a research-pace usage pattern (a handful of
    # symbols looked up over a working session) while bounding the
    # damage if the URL leaks. The cache (Phase 2.2b) means a repeat
    # ?refresh=false request costs nothing, so the limit only kicks
    # in for genuinely new (symbol, focus) combinations or
    # ?refresh=true calls. Set to 0 to disable rate limiting entirely
    # (useful for tests and single-user dev). In-memory token bucket
    # keyed on Fly-Client-IP (when it parses) or the connection's peer.
    RESEARCH_RATE_LIMIT_PER_HOUR: int = 3
    # Shared-password gate for /v1/research/* (Phase 3.0). When this
    # value is empty, the auth dependency is a pass-through — local dev
    # and the existing test suite keep working without a token. When
    # set (production: Fly secret), every request to a protected route
    # must carry ``Authorization: Bearer <secret>``. Constant-time
    # compared via ``hmac.compare_digest``. This is intentionally a
    # single shared secret (not per-user auth) — sized for personal /
    # small-group use; swap for Clerk / magic-link when multi-user
    # accounts land. See ADR 0004 for the trade-off.
    BACKEND_SHARED_SECRET: str = ""
    # The owner's second key (ADR 0009, amended 2026-11-15): routes under
    # /v1/owner hold the owner's own account data and need it in an
    # ``X-Owner-Key`` header on top of the shared secret, which is also a
    # GitHub Actions secret. Empty: those routes answer 404, local dev
    # included. Set, it must be at least 32 characters and differ from the
    # shared secret, or the app won't start. A Fly secret; the owner keeps
    # it in their password manager.
    OWNER_KEY: SecretStr = SecretStr("")
    # Wrong owner keys one caller (an IPv6 one by its /64) may send per hour
    # before it's locked out, the right key included, until a try refills.
    # There is no off switch: 1 to 100.
    OWNER_KEY_FAILURES_PER_HOUR: int = Field(default=10, ge=1, le=100)
    # The owner's trade copy's key (owner_vault.py, ADR 0009 amended): 32
    # random bytes, base64, a Fly secret the owner also keeps in their
    # password manager. Each stored transaction is sealed under it
    # (AES-256-GCM). Empty: no copy is kept, and nothing in the clear.
    OWNER_VAULT_KEY: SecretStr = SecretStr("")
    # CORS allowlist origin for the frontend (Phase 3.0). When empty,
    # CORS middleware is not installed (same-origin only). When set,
    # exactly one origin is allowlisted (e.g.
    # ``https://market-agent.vercel.app``) — never ``*`` because the
    # frontend sends an Authorization header which CORS treats as a
    # credential-adjacent surface. Allow-methods is GET/POST/OPTIONS,
    # allow-headers is Authorization/Content-Type/X-Owner-Key, allow-credentials
    # is False (we use bearer tokens, not cookies).
    FRONTEND_ORIGIN: str = ""
    # Public read-only demo (app/services/demo.py). A comma-separated
    # list of tickers whose latest stored report and stored prices
    # anyone may read at /v1/demo/* without the shared secret. Those
    # routes never generate a report or call a provider. Empty (the
    # default) turns the demo off.
    DEMO_SYMBOLS: str = ""
    # Requests per minute one IP may make to the demo routes. They are
    # open and cheap (cached bytes), so this is about one caller
    # crowding out the rest, not about money. A dashboard page makes
    # three. 0 disables the limit.
    DEMO_RATE_LIMIT_PER_MINUTE: int = 120
    # Tickers the daily IV snapshot run (app/services/options_snapshots.py,
    # ADR 0008) always records, comma-separated. Symbols whose options page
    # was opened recently are added to these, up to 30 in all.
    OPTIONS_SNAPSHOT_SYMBOLS: str = ""
    # Options page builds (cache misses) one IP may start per hour: each is
    # about a dozen Yahoo calls, and Yahoo throttling would hit every
    # yfinance tool. Cached reports are free. 0 disables the limit.
    OPTIONS_RATE_LIMIT_PER_HOUR: int = 60
    # Cited reads of the options page (ADR 0008, PR5) one IP may have
    # written per hour: each is a model call. A read already written for
    # the same quotes is free. 0 disables the limit.
    OPTIONS_READ_RATE_LIMIT_PER_HOUR: int = 20
    # Tickers whose whole option chain the daily run also reads, after the
    # snapshots, to store total open interest across every expiry
    # (option_oi_totals): one Yahoo call per listed expiry, so a short
    # list. Empty = off.
    OPTIONS_FULL_CHAIN_SYMBOLS: str = ""
    # The owner's tastytrade account (ADR 0009): a personal OAuth app's
    # client ID and secret and its grant's refresh token. The client asks
    # for the read scope only and calls GET endpoints only. An empty secret
    # or token turns tastytrade off. The refresh token never expires and
    # opens the owner's brokerage account: never log these, and set them
    # as Fly secrets only. SecretStr, so printing the settings shows
    # "**********". The API address is one of tastytrade's two (production,
    # sandbox), so a typo can't send the refresh token anywhere else.
    TASTYTRADE_CLIENT_ID: str = ""
    TASTYTRADE_CLIENT_SECRET: SecretStr = SecretStr("")
    TASTYTRADE_REFRESH_TOKEN: SecretStr = SecretStr("")
    TASTYTRADE_API_URL: Literal["https://api.tastyworks.com", "https://api.cert.tastyworks.com"] = (
        "https://api.tastyworks.com"
    )

    # A setting that fails to validate stops the app before it starts; without
    # hide_input_in_errors, pydantic's message would quote the settings'
    # values (a slice of the tastytrade refresh token included) into the log.
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", hide_input_in_errors=True)

    @field_validator("OPTIONS_SNAPSHOT_SYMBOLS", "OPTIONS_FULL_CHAIN_SYMBOLS")
    @classmethod
    def _tickers_are_tickers(cls, value: str) -> str:
        """The run and the alarm read these with parse_symbols, which drops
        an entry that isn't a ticker: a typo would never be snapshotted and
        nothing would say. So refuse to start, naming it. In production the
        entries come from fly.toml, which is public. Locally they come from
        .env, where a line that lost its newline or an unclosed quote runs
        another setting into this one, so an entry is quoted only when it's
        short and plain, and otherwise named by its place."""
        bad = []
        for place, part in enumerate(value.split(","), start=1):
            entry = part.strip()
            if entry and not SNAPSHOT_TICKER.fullmatch(entry.upper()):
                quotable = _QUOTABLE_ENTRY.fullmatch(entry)
                bad.append(repr(entry) if quotable else f"entry {place} ({len(entry)} characters, not shown)")
        if bad:
            raise ValueError(f"entries that aren't tickers the snapshot can read: {', '.join(bad)}")
        return value

    @model_validator(mode="after")
    def _owner_key_is_strong(self) -> "Settings":
        """Past the shared secret, the owner key is all that guards the
        owner's account, and the lockout resets with each machine: a short
        key, or the shared secret again, would leave it guessable."""
        key = self.OWNER_KEY.get_secret_value()
        if key and len(key) < OWNER_KEY_MIN_LENGTH:
            raise ValueError(f"OWNER_KEY must be at least {OWNER_KEY_MIN_LENGTH} characters (docs/deployment.md §10)")
        if key and key == self.BACKEND_SHARED_SECRET:
            raise ValueError("OWNER_KEY must differ from the shared secret")
        return self

    @model_validator(mode="after")
    def _vault_key_is_a_key(self) -> "Settings":
        """The trade copy's key is 32 random bytes, base64 (docs/deployment.md
        §11); anything else would fail on the first trade, so fail at start."""
        raw = self.OWNER_VAULT_KEY.get_secret_value()
        if not raw:
            return self
        try:
            key = base64.b64decode(raw, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise ValueError("OWNER_VAULT_KEY must be base64") from exc
        if len(key) != VAULT_KEY_BYTES:
            raise ValueError(f"OWNER_VAULT_KEY must be {VAULT_KEY_BYTES} bytes, base64")
        if raw in (self.OWNER_KEY.get_secret_value(), self.BACKEND_SHARED_SECRET):
            raise ValueError("OWNER_VAULT_KEY must differ from the other keys")
        return self


settings = Settings()
