import os

SECRET_KEY = os.environ["SUPERSET_SECRET_KEY"]
SQLALCHEMY_DATABASE_URI = (
    "postgresql+psycopg2://superset:" + os.environ["POSTGRES_PASSWORD"] + "@db:5432/superset"
)
SCARF_ANALYTICS = False
