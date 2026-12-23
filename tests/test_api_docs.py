"""The API's own docs pages: open in development, closed in production
(security.md A05). The demo is public, and the schema listed every route
and parameter to anyone."""

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.api_docs import docs_routes


@pytest.mark.parametrize("app_env", ["prod", "PROD", " prod ", "production"])
def test_production_serves_no_docs_page_and_no_schema(app_env: str) -> None:
    docs = docs_routes(app_env)
    assert (docs.docs_url, docs.redoc_url, docs.openapi_url) == (None, None, None)
    client = TestClient(FastAPI(docs_url=docs.docs_url, redoc_url=docs.redoc_url, openapi_url=docs.openapi_url))
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code == 404, path


@pytest.mark.parametrize("app_env", ["dev", "test", ""])
def test_anywhere_else_keeps_them(app_env: str) -> None:
    docs = docs_routes(app_env)
    assert (docs.docs_url, docs.redoc_url, docs.openapi_url) == ("/docs", "/redoc", "/openapi.json")
