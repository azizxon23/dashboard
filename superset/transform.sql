INSERT INTO weather.location(location_id, name)
SELECT loc->>'id', loc->>'name'
FROM weather.source_file f CROSS JOIN LATERAL jsonb_array_elements(f.payload) loc
WHERE f.filename = 'locations.json'
ON CONFLICT (location_id) DO UPDATE SET name = EXCLUDED.name;

INSERT INTO weather.location_profile
SELECT loc->>'id', (loc->>'lat')::double precision, (loc->>'lon')::double precision,
       (weather.payload->(loc->>'id')->>'latitude')::double precision,
       (weather.payload->(loc->>'id')->>'longitude')::double precision
FROM weather.source_file locations
CROSS JOIN LATERAL jsonb_array_elements(locations.payload) loc
JOIN weather.source_file weather ON weather.filename = 'weather-2025.json'
WHERE locations.filename = 'locations.json'
ON CONFLICT (location_id) DO UPDATE SET
    sample_latitude = EXCLUDED.sample_latitude, sample_longitude = EXCLUDED.sample_longitude,
    grid_latitude = EXCLUDED.grid_latitude, grid_longitude = EXCLUDED.grid_longitude;

INSERT INTO weather.observation
SELECT location_id, time_entry::date, (daily->'rain_sum'->>idx)::numeric,
       (daily->'precipitation_sum'->>idx)::numeric, (daily->'et0_fao_evapotranspiration'->>idx)::numeric,
       (daily->'temperature_2m_mean'->>idx)::numeric, (daily->'relative_humidity_2m_mean'->>idx)::numeric,
       (daily->'wind_speed_10m_mean'->>idx)::numeric
FROM weather.source_file f
CROSS JOIN LATERAL jsonb_each(f.payload) item(location_id, entry)
CROSS JOIN LATERAL (SELECT entry->'daily' AS daily) d
CROSS JOIN LATERAL jsonb_array_elements_text(daily->'time') WITH ORDINALITY t(time_entry, ordinal)
CROSS JOIN LATERAL (SELECT (ordinal - 1)::integer AS idx) n
WHERE f.filename = 'weather-2025.json'
ON CONFLICT (location_id, day) DO UPDATE SET
    rainfall_mm = EXCLUDED.rainfall_mm, precipitation_mm = EXCLUDED.precipitation_mm,
    et0_mm = EXCLUDED.et0_mm, temperature_c = EXCLUDED.temperature_c,
    humidity_pct = EXCLUDED.humidity_pct, wind_kmh = EXCLUDED.wind_kmh;

INSERT INTO weather.global_observation
SELECT (item->>'date')::date, (item->>'rain_sum')::numeric, (item->>'precipitation_sum')::numeric,
       (item->>'et0_fao_evapotranspiration')::numeric, (item->>'temperature_2m_mean')::numeric
FROM weather.source_file f CROSS JOIN LATERAL jsonb_array_elements(f.payload) item
WHERE f.filename = 'global-2025.json'
ON CONFLICT (day) DO UPDATE SET
    rainfall_mm = EXCLUDED.rainfall_mm, precipitation_mm = EXCLUDED.precipitation_mm,
    et0_mm = EXCLUDED.et0_mm, temperature_c = EXCLUDED.temperature_c;

INSERT INTO weather.crop_scenario VALUES
('low', 'Low Kc (0.70)', 0.70), ('reference', 'Reference Kc (1.00)', 1.00), ('high', 'High Kc (1.15)', 1.15)
ON CONFLICT (scenario_id) DO UPDATE SET label = EXCLUDED.label, kc = EXCLUDED.kc;

INSERT INTO weather.location_scenario
SELECT location_id, scenario_id FROM weather.location CROSS JOIN weather.crop_scenario
ON CONFLICT DO NOTHING;
