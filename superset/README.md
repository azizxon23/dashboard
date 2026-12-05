# Tashkent Irrigation Observatory presentation

## Start and open

Start Docker Desktop. In the dashboard project folder in VS Code, run:

```sh
python3 superset/start.py
```

Open the [local Superset dashboard](http://localhost:8089/superset/dashboard/tashkent-irrigation/). Sign in as `admin`. The generated password is the value of `DASHBOARD_ADMIN_PASSWORD` in `superset/.env`. For DBeaver, open the **Tashkent Weather** PostgreSQL connection. Use host `127.0.0.1`, port `55432`, database `superset`, username `weather_reader`, and the `WEATHER_READER_PASSWORD` from the same file. Keep the credentials file private.

## 1. Show the dataset and the Docker connection

Open the [GitHub dataset at the exact revision Docker uses](https://github.com/azizxon23/dashboard/tree/389d6531d19cec6c2b32facc3721c1b1b97a649d/data). Show the three JSON assets:

- [locations.json](https://raw.githubusercontent.com/azizxon23/dashboard/389d6531d19cec6c2b32facc3721c1b1b97a649d/data/locations.json) contains the sampled coordinates.
- [weather-2025.json](https://raw.githubusercontent.com/azizxon23/dashboard/389d6531d19cec6c2b32facc3721c1b1b97a649d/data/weather-2025.json) contains daily Open-Meteo ERA5 data for the city reference and 12 districts. The `scripts/snapshot.mjs` script documents and reproduces the download.
- [global-2025.json](https://raw.githubusercontent.com/azizxon23/dashboard/389d6531d19cec6c2b32facc3721c1b1b97a649d/data/global-2025.json) contains the daily global land estimate derived from 35 ERA5 land points. The `scripts/global-snapshot.mjs` script reproduces the estimate.

In VS Code's terminal, show the three Compose services and the import log:

```sh
cd superset
docker compose ps -a
docker compose logs init
```

In order, Docker Compose starts PostgreSQL (`db`), runs the Python importer in the one-shot `init` container, and starts Superset (`app`) after initialization succeeds. It is expected for `init` to show **Exited (0)**. The loader in [bootstrap.py](bootstrap.py) downloads each file from GitHub, verifies the SHA-256 checksum, and inserts the raw JSON into `weather.source_file`. PostgreSQL executes [transform.sql](transform.sql) to split the arrays into typed rows. In DBeaver, the first statement in [presentation.sql](presentation.sql) shows the URL, checksum and load timestamp. The second shows the resulting daily records. There are 4,745 local observations (13 × 365) and 365 global estimates stored once each.

## 2. Show the relationships in DBeaver

Refresh the **weather** schema under **Tashkent Weather**, open the schema, and select **Diagram**. Zoom to fit or choose **Arrange Diagram** as needed. PostgreSQL enforces these actual relationships in [schema.sql](schema.sql).

| Relationship | What to point at |
| --- | --- |
| **One-to-one** | `location → location_profile`. The profile's `location_id` is both its primary key and a foreign key, so each location can have at most one profile. Every imported location has one. |
| **One-to-many** | `location → observation`. The observation primary key is `(location_id, day)`. One location has 365 observations, one per date. |
| **Many-to-many** | `location → location_scenario ← crop_scenario`. Two foreign keys and a composite primary key connect many locations to many scenarios and prevent duplicates. In the ER diagram, show the two relationships into the junction table. |

Statements 3–5 in [presentation.sql](presentation.sql) demonstrate these relationships with real queries. To run one statement in DBeaver, put the cursor inside it and choose **SQL Editor → Execute SQL Statement**. [DBeaver ER diagram instructions](https://dbeaver.com/docs/dbeaver/ER-Diagrams/)

## 3. Show the Superset visuals

Set **District** to **Bektemir**, use October 1, 2025 through January 1, 2026 (exclusive), and apply the date filter.

- The **rainfall bar chart** compares monthly totals.
- The **ET₀, ET₀ minus precipitation, and temperature lines** show how the values change over time. A negative ET₀-minus-precipitation means precipitation exceeded reference demand.
- The **precipitation pie chart** shows the selected location's share of liquid rain versus the remaining precipitation in water-equivalent millimetres.
- The **prediction line and table** show estimated duration and the depletion date for each historical starting date and coefficient. Show the table to explain a specific prediction.

Statement 6 returns the same monthly values for the weather series. The global curve is a benchmark from sampled land points. Changing the district changes the local series while keeping the same global benchmark.

## 4. Demonstrate what PostgreSQL predicts

Ask **How long could 10 L cover the modeled crop water demand on a 1 m² plot under the weather sequence observed from a chosen date?**

For each day, PostgreSQL calculates **daily demand (L) = ET₀ (mm) × crop coefficient × plot area (m²)**. One millimetre over one square metre equals one litre. For example, if ET₀ is 4 mm and the coefficient is 1, demand on a 1 m² plot is 4 L that day. PostgreSQL adds daily demand until it reaches 10 L. On the crossing day it estimates a fraction of a day, assuming an even rate within the day. If the available record ends first, the table shows the status and leaves the estimated duration blank.

Use July 1, 2025 as the start date. Run statement 7, then change 10 to 20 litres or change the area from 1 m² to 2 m². Statement 8 displays the same values Superset reads. The coefficients 0.70, 1.00 and 1.15 are illustrative scenarios. Explain that this is a historical weather replay and a baseline for your dissertation. It estimates how long water could cover crop demand under the assumptions. Actual field estimates need rainfall effectiveness, soil storage, irrigation losses, and crop-stage measurements. [FAO-56 crop coefficient method](https://www.fao.org/4/x0490e/x0490e0a.htm)

### Show exactly how the prediction is linked in Docker

Open `compose.yaml`, then `schema.sql`, then the SQL query in DBeaver. The picture is:

```text
GitHub JSON → Docker init → PostgreSQL source_file → weather.observation
                                     weather.observation + crop scenario
                                                       ↓
                         PostgreSQL weather.predict_water_duration(...)
                                                       ↓
                               PostgreSQL weather.prediction_scenarios
                                                       ↓
                                  Superset chart and table in Docker
```

The Docker image contains the SQL definition. The init container applies it to the PostgreSQL service at internal hostname `db` on port 5432. When a filter changes, Superset queries the prediction view, which invokes the PostgreSQL function. DBeaver can call the same function and inspect the same view over port 55432. Docker runs and connects the services, PostgreSQL performs the calculation, and Superset displays the returned results.

To stop the containers and keep the database volume, run `docker compose stop` from this folder.
