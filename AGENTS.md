# AGENTS.md

Guidance for coding agents other than Claude Code (Codex and the like) in this repository.

**Read [CLAUDE.md](CLAUDE.md) first, then the docs it imports:** [commands](docs/commands.md), [architecture](docs/architecture.md), [conventions](docs/conventions.md), [testing](docs/testing.md), [security](docs/security.md) and [workflow](docs/workflow.md). They are the project's instructions for every agent. A line `@docs/x.md` in CLAUDE.md means "read that file too".

This file only points there, so the two can't drift apart: until 2026-12-22 it was a copy of CLAUDE.md from 2026-11-13 that still described a product the repo had moved past.

What matters most before any work:

- **What to build:** [ADR 0010](docs/adr/0010-trading-loop-center.md). The owner's options trading loop is the center; the research dashboard is kept working, not extended.
- **The owner's data:** tastytrade's data and the owner's trades stay out of prompts, logs and anything you print. An agent session is a third party under tastytrade's terms, so checks print counts and yes/no, never values ([ADR 0009](docs/adr/0009-tastytrade-live-personal.md)).
