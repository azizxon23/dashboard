CREATE SCHEMA IF NOT EXISTS weather;

CREATE TABLE IF NOT EXISTS weather.source_file (
    filename text PRIMARY KEY,
    github_url text NOT NULL,
    sha256 text NOT NULL,
    loaded_at timestamptz NOT NULL DEFAULT now(),
    payload jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS weather.location (
    location_id text PRIMARY KEY,
    name text NOT NULL UNIQUE
);

-- Shared PK and FK enforce at most one grid profile for each location.
CREATE TABLE IF NOT EXISTS weather.location_profile (
    location_id text PRIMARY KEY REFERENCES weather.location,
    sample_latitude double precision NOT NULL,
    sample_longitude double precision NOT NULL,
    grid_latitude double precision NOT NULL,
    grid_longitude double precision NOT NULL
);

-- Each location has many daily observations.
CREATE TABLE IF NOT EXISTS weather.observation (
    location_id text REFERENCES weather.location,
    day date NOT NULL,
    rainfall_mm numeric NOT NULL CHECK (rainfall_mm >= 0),
    precipitation_mm numeric NOT NULL CHECK (precipitation_mm >= 0),
    et0_mm numeric NOT NULL CHECK (et0_mm >= 0),
    temperature_c numeric NOT NULL,
    humidity_pct numeric NOT NULL,
    wind_kmh numeric NOT NULL,
    PRIMARY KEY (location_id, day)
);

CREATE TABLE IF NOT EXISTS weather.global_observation (
    day date PRIMARY KEY,
    rainfall_mm numeric NOT NULL,
    precipitation_mm numeric NOT NULL,
    et0_mm numeric NOT NULL,
    temperature_c numeric NOT NULL
);

CREATE TABLE IF NOT EXISTS weather.crop_scenario (
    scenario_id text PRIMARY KEY,
    label text NOT NULL UNIQUE,
    kc numeric NOT NULL CHECK (kc > 0)
);

-- A location can support multiple demo scenarios, and a scenario can be run at multiple locations.
CREATE TABLE IF NOT EXISTS weather.location_scenario (
    location_id text REFERENCES weather.location,
    scenario_id text REFERENCES weather.crop_scenario,
    PRIMARY KEY (location_id, scenario_id)
);

CREATE OR REPLACE VIEW weather.dashboard_weather AS
SELECT o.day::timestamp AS day, l.name AS location, 'Selected location'::text AS series,
       o.rainfall_mm, o.et0_mm, o.et0_mm - o.precipitation_mm AS balance_mm, o.temperature_c
FROM weather.observation o JOIN weather.location l USING (location_id)
UNION ALL
SELECT g.day::timestamp, l.name, 'Estimated global land average',
       g.rainfall_mm, g.et0_mm, g.et0_mm - g.precipitation_mm, g.temperature_c
FROM weather.global_observation g CROSS JOIN weather.location l;

CREATE OR REPLACE VIEW weather.precipitation_mix AS
SELECT o.day::timestamp AS day, l.name AS location, part.component, part.amount_mm
FROM weather.observation o
JOIN weather.location l USING (location_id)
CROSS JOIN LATERAL (
    VALUES ('Rainfall', LEAST(o.rainfall_mm, o.precipitation_mm)),
           ('Other precipitation (water equivalent)', GREATEST(o.precipitation_mm - o.rainfall_mm, 0))
) AS part(component, amount_mm);

-- First crossing of cumulative crop water demand. The fraction assumes a uniform rate during that day.
CREATE OR REPLACE FUNCTION weather.predict_water_duration(
    p_location text, p_start date, p_litres numeric DEFAULT 10,
    p_area_m2 numeric DEFAULT 1, p_scenario text DEFAULT 'reference', p_horizon integer DEFAULT 30
)
RETURNS TABLE (estimated_days numeric, depletion_date date, covered_days integer,
               demand_litres numeric, status text)
LANGUAGE sql STABLE AS $$
    WITH days AS (
        SELECT o.day, o.et0_mm * s.kc * p_area_m2 AS demand
        FROM weather.observation o
        JOIN weather.location_scenario ls USING (location_id)
        JOIN weather.crop_scenario s USING (scenario_id)
        WHERE o.location_id = p_location AND s.scenario_id = p_scenario
          AND p_litres > 0 AND p_area_m2 > 0 AND p_horizon BETWEEN 1 AND 366
          AND o.day >= p_start AND o.day - p_start < p_horizon
    ), totals AS (
        SELECT day, demand, SUM(demand) OVER (ORDER BY day) AS cumulative,
               ROW_NUMBER() OVER (ORDER BY day) - 1 AS days_elapsed
        FROM days
    ), coverage AS (
        SELECT COUNT(*)::integer AS n, MAX(cumulative) AS used
        FROM totals WHERE day - p_start = days_elapsed
    ), crossing AS (
        SELECT day, demand, cumulative, days_elapsed FROM totals
        WHERE cumulative >= p_litres AND day - p_start = days_elapsed
        ORDER BY day LIMIT 1
    )
    SELECT ROUND(c.days_elapsed + (p_litres - (c.cumulative - c.demand)) / NULLIF(c.demand, 0), 2),
           c.day, v.n, ROUND(v.used, 2),
           CASE WHEN c.day IS NOT NULL THEN 'Estimated depletion'
                WHEN v.n = 0 THEN 'No matching days or invalid inputs'
                WHEN v.n < p_horizon THEN 'Not depleted before available data ends'
                ELSE 'Not depleted within horizon' END
    FROM coverage v LEFT JOIN crossing c ON true;
$$;

CREATE OR REPLACE VIEW weather.prediction_scenarios AS
SELECT o.day::timestamp AS day, l.name AS location, s.label AS scenario,
       s.kc, 10::numeric AS water_litres, 1::numeric AS area_m2,
       p.estimated_days, p.depletion_date, p.covered_days, p.status
FROM weather.observation o JOIN weather.location l USING (location_id)
JOIN weather.location_scenario ls USING (location_id)
JOIN weather.crop_scenario s USING (scenario_id)
CROSS JOIN LATERAL weather.predict_water_duration(o.location_id, o.day, 10, 1, s.scenario_id, 30) p;
