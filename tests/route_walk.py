"""The app's routes as they're served, for the tests that pin who may call what.

Since FastAPI 0.16x an included router is a single entry in ``app.routes``
(``_IncludedRouter``), so a walk over ``app.routes`` sees none of its routes,
and a check like "every write route needs the secret" passes on nothing.
``iter_route_contexts`` is what FastAPI's own OpenAPI generator walks: each
route with its served path (the include's prefix applied) and its dependant
(the router's and the include's dependencies applied).
"""
from __future__ import annotations

from typing import Any

from fastapi import FastAPI
from fastapi.routing import APIRoute, iter_route_contexts


def served_routes(app: FastAPI) -> list[Any]:
    """Every route the app serves, websockets and plain Starlette routes included."""
    return list(iter_route_contexts(app.routes))


def api_routes(app: FastAPI) -> list[Any]:
    """The served HTTP API routes: ``.path``, ``.methods`` and ``.dependant`` as served."""
    return [route for route in served_routes(app) if isinstance(route.original_route, APIRoute)]


def other_routes(app: FastAPI) -> list[Any]:
    """Everything served that isn't an API route: websockets, plain routes, mounts."""
    return [route for route in served_routes(app) if not isinstance(route.original_route, APIRoute)]
