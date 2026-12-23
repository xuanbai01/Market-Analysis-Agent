FROM python:3.11-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

# Install exactly what CI tests: requirements.txt is uv.lock's export, every
# package pinned and hashed (uv export --frozen --no-dev --no-emit-project
# --format requirements-txt -o requirements.txt). pip refuses a package
# without a hash, so a missing sub-library fails the build, and
# tests/test_dockerfile_deps.py fails CI when the export and the lock differ.
COPY requirements.txt ./
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir --require-hashes -r requirements.txt

# Copy the app code + migrations.
COPY app ./app
COPY alembic ./alembic
COPY alembic.ini ./alembic.ini

EXPOSE 8000

# Start the API only. Migrations run once per deploy, not on every wake:
# Fly's release_command (fly.toml) runs `alembic upgrade head` before a new
# release starts, docker-compose.yml runs it before uvicorn for the dev
# loop, and CI runs it in this image before the boot check. Until 2026-12-22
# this CMD ran it first, which put the migration on every auto-stopped
# machine's wake (about 6 s in all).
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
