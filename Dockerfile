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

# Apply any pending migrations before starting the API. Keeps
# `docker compose up` a single-command dev loop; in prod, run
# `alembic upgrade head` as a separate pre-deploy step.
CMD ["sh", "-c", "alembic upgrade head && uvicorn app.main:app --host 0.0.0.0 --port 8000"]
