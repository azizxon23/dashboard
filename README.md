# Tashkent Irrigation Observatory

Historical weather dashboard for the dissertation on machine-learning support for irrigation timing and quantity. The dashboard covers Tashkent city and its 12 city districts.

## Run locally

```sh
python3 -m http.server 8000
```

Open http://localhost:8000. GitHub Pages can serve the same files directly from the repository root. No package installation or API key is required for the public archive.

Choose a reference point with the location filter or map. Choose inclusive start and end dates, or select One month and enter a month and year. Apply the period to update all charts. Group by day, month, or year. Daily grouping is available for ranges up to 366 days. Download CSV exports one row per requested day in the selected period, with request and grid coordinates, date, source and all metrics. Missing values are empty. The source uses local day boundaries in Asia/Tashkent.

## Data and interpretation

- [Open-Meteo Historical Weather API](https://open-meteo.com/en/docs/historical-weather-api) serves ECMWF ERA5 reanalysis on an approximately 25 km grid. Data are attributed to Open-Meteo under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The dashboard ships with a complete 2025 archive snapshot and requests other years (from 1940) on demand. A six-day delay allows archive updates for recent dates.
- Each district is sampled at a point inside its contemporary polygon. The point is the midpoint of the widest interior segment from horizontal scans through the central 30% of the district's latitude range. The city reference is a central point. Nearest grid-cell selection can return the same coordinates for adjacent districts. The CSV preserves both requested and returned coordinates.
- Daily mean temperature, relative humidity and wind speed are averaged by period. Rainfall, total precipitation and reference evapotranspiration (ET₀) are summed where every day in the period is available. Total precipitation includes frozen precipitation. The balance is ET₀ minus total precipitation. Positive values indicate that reference evapotranspiration exceeded precipitation over the selected interval.
- The weather layer can be joined to field records by location and local date. Field-level soil-moisture prediction and irrigation advice depend on measured soil moisture, crop information, soil properties, and irrigation records.
- District roster from the [Tashkent City Administration](https://tashkent.uz/en/districts). Polygons from [GeoJSON-Uzbekistan at the pinned revision](https://github.com/akbartus/GeoJSON-Uzbekistan/tree/e816d095d6908754d54dede54d774e12cc9fc89b), based on [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). See the [upstream boundary repository license](data/BOUNDARY-LICENSE.txt).

Reproduce the bundled 2025 snapshot with Node.js and curl.

```sh
node scripts/snapshot.mjs 2025
```

## Global land comparison

The four charts compare the selected location with an estimated global land average for rainfall, reference ET₀, ET₀ minus precipitation, and mean air temperature. The benchmark uses 35 equally weighted ERA5 points on land from a 128-point Fibonacci lattice. Its points use latitudes `asin(1 − 2(i + 0.5)/128)` and longitudes `(i × 180(3 − √5) mod 360) − 180`, for indices 0 through 127. Land points are selected with the [Natural Earth 1:110m land polygons](https://www.naturalearthdata.com/downloads/110m-physical-vectors/110m-land/). Oceans are excluded. This coarse spatial sample estimates the global land average. It uses Asia/Tashkent day boundaries and requires every point to have a value for that daily metric.

The 2025 benchmark is bundled. For other dates the dashboard queries the same points from the Open-Meteo archive. Chart data tables show both series. The CSV exports all daily weather metrics for the selected location.

```sh
node scripts/global-snapshot.mjs 2025
```

## Apache Superset and Docker

The [local Apache Superset setup](superset/README.md) downloads the pinned 2025 dataset from GitHub when Docker starts, normalizes it in PostgreSQL, and displays the weather and crop-water predictions in Superset. The guide includes DBeaver relationship and SQL demonstrations.
