"""Whether the API serves its own docs pages (security.md A05).

In production the Swagger UI, ReDoc and the OpenAPI schema are off: the
demo is public, and the schema listed every route and parameter to anyone
who asked (the owner routes were already left out of it). Everywhere else,
local development included, they stay at their usual addresses.
"""

from dataclasses import dataclass

# The names production goes by: `APP_ENV=prod` in fly.toml, and the long form.
PRODUCTION = {"prod", "production"}


@dataclass(frozen=True)
class DocsRoutes:
    docs_url: str | None
    redoc_url: str | None
    openapi_url: str | None


def docs_routes(app_env: str) -> DocsRoutes:
    if app_env.strip().lower() in PRODUCTION:
        return DocsRoutes(docs_url=None, redoc_url=None, openapi_url=None)
    return DocsRoutes(docs_url="/docs", redoc_url="/redoc", openapi_url="/openapi.json")
