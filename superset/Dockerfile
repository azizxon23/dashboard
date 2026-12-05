FROM apache/superset:6.0.0
USER root
RUN uv pip install --python /app/.venv/bin/python psycopg2-binary==2.9.11
USER superset
COPY superset/bootstrap.py superset/superset_config.py superset/schema.sql superset/transform.sql /opt/dashboard/
