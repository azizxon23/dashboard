-- 1 / GitHub provenance. Each row represents an actual verified Docker download.
SELECT filename, github_url, sha256, loaded_at FROM weather.source_file ORDER BY filename;

-- 2 / Downloaded source record after PostgreSQL split the arrays into daily rows.
SELECT l.name, o.day, o.rainfall_mm, o.precipitation_mm, o.et0_mm,
       o.temperature_c, o.humidity_pct, o.wind_kmh
FROM weather.observation o JOIN weather.location l USING (location_id)
WHERE l.location_id = 'bektemir' ORDER BY o.day LIMIT 10;

-- 3 / One-to-one. This should return equal location and profile counts.
SELECT COUNT(*) AS locations, COUNT(p.location_id) AS profiles
FROM weather.location l LEFT JOIN weather.location_profile p USING (location_id);

-- 4 / One-to-many. Each district has a year of daily observations.
SELECT l.name, COUNT(o.day) AS observed_days
FROM weather.location l JOIN weather.observation o USING (location_id)
GROUP BY l.name ORDER BY l.name;

-- 5 / Many-to-many. Read both sides through the junction table.
SELECT l.name, s.label, s.kc
FROM weather.location_scenario ls
JOIN weather.location l USING (location_id)
JOIN weather.crop_scenario s USING (scenario_id)
ORDER BY l.name, s.kc;

-- 6 / Values behind the bar and line charts. Superset date end is exclusive.
SELECT DATE_TRUNC('month', day)::date AS month, series, COUNT(*) AS days,
       ROUND(SUM(rainfall_mm), 1) AS rainfall_mm, ROUND(SUM(et0_mm), 1) AS et0_mm,
       ROUND(SUM(balance_mm), 1) AS et0_minus_precipitation_mm,
       ROUND(AVG(temperature_c), 1) AS mean_air_temperature_c
FROM weather.dashboard_weather
WHERE location = 'Bektemir' AND day >= DATE '2025-10-01' AND day < DATE '2026-01-01'
GROUP BY 1, 2 ORDER BY 1, 2;

-- 7 / Run PostgreSQL's prediction directly. Try changing 10 to 20 or 1 to 2.
-- Arguments: district key, start, water litres, area m², scenario key, horizon days.
SELECT * FROM weather.predict_water_duration('bektemir', DATE '2025-07-01', 10, 1, 'reference', 30);

-- 8 / Same inputs as Superset's prediction chart and table.
SELECT day::date, location, scenario, water_litres, area_m2, estimated_days, depletion_date, status
FROM weather.prediction_scenarios
WHERE day = DATE '2025-07-01' AND location = 'Bektemir'
ORDER BY kc;
