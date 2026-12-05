"""Import the bundled ERA5 snapshot and seed a native Superset dashboard."""
from hashlib import sha256
import json
import os
from pathlib import Path
from urllib.request import urlopen
from uuid import uuid5, NAMESPACE_URL

from sqlalchemy import create_engine, text
from superset.app import create_app


FILES = Path(__file__).resolve().parent
GITHUB_DATA = "https://raw.githubusercontent.com/azizxon23/dashboard/389d6531d19cec6c2b32facc3721c1b1b97a649d/data/"
DATA_HASHES = {
    "locations.json": "bf974af4d85bb4f20b4707775f7ec955db1d6ba6b3d83cfcec3df98acfc3df81",
    "weather-2025.json": "0555dab2a0ce0f587e56d33626291274434527b35f1e991cd1e0d7a43461b037",
    "global-2025.json": "b8b72c3116c624ac8897b3be894fac73d493d6b6c922b741b6e0ef3c1bdf7b6f",
}
SCHEMA = "weather"
TABLE = "dashboard_weather"
SLUG = "tashkent-irrigation"
CITY = "Tashkent city reference"
GLOBAL = "Estimated global land average"
CHARTS = (
    ("Rainfall (mm)", "rainfall_mm", "SUM"),
    ("Reference ET₀ (mm)", "et0_mm", "SUM"),
    ("ET₀ − precipitation (mm)", "balance_mm", "SUM"),
    ("Mean air temperature (°C)", "temperature_c", "AVG"),
)


def fetch_dataset():
    for filename, expected in DATA_HASHES.items():
        url = GITHUB_DATA + filename
        with urlopen(url, timeout=25) as response:
            content = response.read()
        if sha256(content).hexdigest() != expected:
            raise ValueError(f"GitHub dataset checksum mismatch for {filename}")
        print(f"Downloaded and verified {filename} from {url}", flush=True)
        yield {"filename": filename, "url": url, "sha": expected, "payload": content.decode()}


def seed_weather(uri):
    sources = list(fetch_dataset())
    engine = create_engine(uri, hide_parameters=True)
    with engine.begin() as conn:
        conn.exec_driver_sql((FILES / "schema.sql").read_text())
        conn.execute(text("""
            INSERT INTO weather.source_file(filename, github_url, sha256, payload)
            VALUES (:filename, :url, :sha, CAST(:payload AS jsonb))
            ON CONFLICT (filename) DO UPDATE SET
                github_url = EXCLUDED.github_url, sha256 = EXCLUDED.sha256,
                payload = EXCLUDED.payload, loaded_at = now()
        """), sources)
        conn.exec_driver_sql((FILES / "transform.sql").read_text())
        reader = conn.execute(text("SELECT 1 FROM pg_roles WHERE rolname = 'weather_reader'")).scalar()
        if reader is None:
            conn.execute(text("CREATE ROLE weather_reader LOGIN"))
        conn.execute(text("ALTER ROLE weather_reader PASSWORD :password"),
                     {"password": os.environ["WEATHER_READER_PASSWORD"]})
        conn.execute(text("GRANT USAGE ON SCHEMA weather TO weather_reader"))
        conn.execute(text("GRANT SELECT ON ALL TABLES IN SCHEMA weather TO weather_reader"))
        local = conn.execute(text("SELECT COUNT(*) FROM weather.observation")).scalar()
        global_count = conn.execute(text("SELECT COUNT(*) FROM weather.global_observation")).scalar()
        if (local, global_count) != (4745, 365):
            raise RuntimeError(f"Unexpected weather row counts: {local}, {global_count}")
    print(f"PostgreSQL transformed {local} local days and {global_count} global days.", flush=True)


def dataset(database, owner, name, columns):
    table = db.session.query(SqlaTable).filter_by(database=database, schema=SCHEMA, table_name=name).first()
    if table is None:
        table = SqlaTable(table_name=name, schema=SCHEMA, database=database, owners=[owner],
                          main_dttm_col="day", columns=[
                              TableColumn(column_name=column, type=kind, is_dttm=column == "day",
                                          filterable=True, groupby=True)
                              for column, kind in columns.items()
                          ])
        db.session.add(table)
        db.session.flush()
    return table


def store_chart(title, key, table, owner, form):
    chart_uuid = uuid5(NAMESPACE_URL, SLUG + "/" + key)
    chart = db.session.query(Slice).filter_by(uuid=chart_uuid).first()
    form = {"datasource": f"{table.id}__table", "time_range": "No filter", **form}
    if chart is None:
        chart = Slice(uuid=chart_uuid, owners=[owner])
        db.session.add(chart)
    chart.slice_name = title
    chart.viz_type = form["viz_type"]
    chart.datasource_type = "table"
    chart.datasource_id = table.id
    chart.datasource_name = table.table_name
    chart.params = json.dumps(form)
    chart.query_context = None
    return chart


def sql_metric(column, aggregate, label):
    return {"expressionType": "SQL", "sqlExpression": f"{aggregate}({column})",
            "label": label, "optionName": column, "hasCustomLabel": True}


def make_chart(title, column, aggregate, table, owner):
    metric = sql_metric(column, aggregate, title)
    form = {
        "datasource": f"{table.id}__table", "viz_type": "echarts_timeseries_bar" if column == "rainfall_mm" else "echarts_timeseries_line",
        "x_axis": "day", "time_grain_sqla": "P1M", "time_range": "No filter",
        "metrics": [metric], "groupby": ["series"], "row_limit": 10000,
        "order_desc": False, "show_legend": True, "legendType": "scroll",
        "legendOrientation": "top", "truncateYAxis": True,
        "y_axis_format": ",.1f", "tooltipTimeFormat": "smart_date",
    }
    return store_chart(title, column, table, owner, form)



def dashboard_layout(charts):
    result = {
        "DASHBOARD_VERSION_KEY": "v2",
        "ROOT_ID": {"id": "ROOT_ID", "type": "ROOT", "children": ["GRID_ID"]},
        "GRID_ID": {"id": "GRID_ID", "type": "GRID", "children": [], "parents": ["ROOT_ID"]},
    }
    for index in range((len(charts) + 1) // 2):
        row_id = f"ROW-{index}"
        result["GRID_ID"]["children"].append(row_id)
        parents = ["ROOT_ID", "GRID_ID"]
        keys = []
        for chart in charts[index * 2:index * 2 + 2]:
            key = f"CHART-{chart.id}"
            keys.append(key)
            result[key] = {"id": key, "type": "CHART", "children": [], "parents": [*parents, row_id],
                           "meta": {"chartId": chart.id, "uuid": str(chart.uuid),
                                    "sliceName": chart.slice_name, "width": 12 if index == len(charts) // 2 and len(charts) % 2 else 6, "height": 46}}
        result[row_id] = {"id": row_id, "type": "ROW", "children": keys, "parents": parents,
                          "meta": {"background": "BACKGROUND_TRANSPARENT"}}
    return result


def filter_config(key, name, kind, targets, mask, control=None):
    return {
        "id": f"NATIVE_FILTER-{key}", "name": name, "filterType": kind, "type": "NATIVE_FILTER",
        "targets": targets, "defaultDataMask": mask, "controlValues": control or {},
        "cascadeParentIds": [], "scope": {"rootPath": ["ROOT_ID"], "excluded": []},
        "description": "",
    }


def seed_dashboard(app, uri):
    manager = app.appbuilder.sm
    owner = manager.find_user(username="admin")
    if owner is None:
        owner = manager.add_user("admin", "Dashboard", "Admin", "admin@localhost.invalid",
                                 manager.find_role("Admin"), os.environ["DASHBOARD_ADMIN_PASSWORD"])
    dashboard = db.session.query(Dashboard).filter_by(slug=SLUG).first()
    database = db.session.query(Database).filter_by(database_name="Tashkent ERA5 weather").first()
    if database is None:
        database = Database(database_name="Tashkent ERA5 weather", expose_in_sqllab=True)
        database.set_sqlalchemy_uri(uri)
        db.session.add(database)
        db.session.flush()
    common = {"day": "TIMESTAMP", "location": "TEXT"}
    table = dataset(database, owner, TABLE, {
        **common, "series": "TEXT", **{key: "NUMERIC" for _, key, _ in CHARTS},
    })
    pie = dataset(database, owner, "precipitation_mix", {
        **common, "component": "TEXT", "amount_mm": "NUMERIC",
    })
    predictions = dataset(database, owner, "prediction_scenarios", {
        **common, "scenario": "TEXT", "kc": "NUMERIC",
        "water_litres": "NUMERIC", "area_m2": "NUMERIC", "estimated_days": "NUMERIC",
        "depletion_date": "DATE", "covered_days": "INTEGER", "status": "TEXT",
    })
    charts = [make_chart(*spec, table, owner) for spec in CHARTS]
    charts.append(store_chart("Precipitation composition (water equivalent)", "precipitation_mix", pie, owner, {
        "viz_type": "pie", "groupby": ["component"], "metric": sql_metric("amount_mm", "SUM", "Precipitation (mm)"),
        "row_limit": 10, "show_legend": True, "show_labels": True, "label_type": "key_percent",
    }))
    charts.append(store_chart("Prediction · days that 10 L covers over 1 m²", "prediction_line", predictions, owner, {
        "viz_type": "echarts_timeseries_line", "x_axis": "day", "time_grain_sqla": "P1D",
        "metrics": [sql_metric("estimated_days", "AVG", "Estimated days")],
        "groupby": ["scenario"], "row_limit": 2000, "show_legend": True, "y_axis_format": ",.2f",
    }))
    charts.append(store_chart("Prediction details · historical start dates", "prediction_table", predictions, owner, {
        "viz_type": "table", "query_mode": "raw", "row_limit": 2000, "page_length": 10,
        "all_columns": ["day", "location", "scenario", "water_litres", "area_m2",
                        "estimated_days", "depletion_date", "covered_days", "status"],
        "order_by_cols": [json.dumps(["day", True])], "include_search": True,
        "granularity_sqla": "day",
    }))
    db.session.flush()
    location = filter_config(
        "location", "District", "filter_select",
        [{"datasetId": ds.id, "column": {"name": "location"}} for ds in (table, pie, predictions)],
        {"extraFormData": {"filters": [{"col": "location", "op": "IN", "val": [CITY]}]},
         "filterState": {"value": [CITY], "label": CITY}},
        {"multiSelect": False, "enableEmptyFilter": False, "defaultToFirstItem": True},
    )
    dates = filter_config("dates", "Date range", "filter_time", [{}],
                          {"extraFormData": {"time_range": "No filter"},
                           "filterState": {"value": "No filter"}})
    if dashboard is None:
        dashboard = Dashboard(dashboard_title="Tashkent Irrigation Observatory", slug=SLUG,
                              owners=[owner], published=True)
        db.session.add(dashboard)
    version = "github-postgres-prediction-v1"
    metadata = json.loads(dashboard.json_metadata or "{}")
    if metadata.get("weather_dashboard_version") != version:
        dashboard.slices = charts
        dashboard.position_json = json.dumps(dashboard_layout(charts))
        dashboard.json_metadata = json.dumps({
            **metadata, "weather_dashboard_version": version,
            "native_filter_configuration": [location, dates],
        })
    db.session.commit()
    print(f"Created dashboard with {len(charts)} charts at /superset/dashboard/{SLUG}/", flush=True)


if __name__ == "__main__":
    app = create_app()
    with app.app_context():
        from superset.connectors.sqla.models import SqlaTable, TableColumn
        from superset.extensions import db
        from superset.models.core import Database
        from superset.models.dashboard import Dashboard
        from superset.models.slice import Slice

        uri = app.config["SQLALCHEMY_DATABASE_URI"]
        seed_weather(uri)
        seed_dashboard(app, uri)
