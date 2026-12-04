export const metrics = [
  { id: 'rain_sum', label: 'Rainfall', unit: 'mm', total: true },
  { id: 'et0_fao_evapotranspiration', label: 'Reference ET₀', unit: 'mm', total: true },
  { id: 'balance', label: 'ET₀ − precipitation', unit: 'mm', total: true },
  { id: 'temperature_2m_mean', label: 'Mean air temperature', unit: '°C' },
  { id: 'relative_humidity_2m_mean', label: 'Mean relative humidity', unit: '%' },
  { id: 'wind_speed_10m_mean', label: 'Mean wind speed', unit: 'km/h' },
  { id: 'precipitation_sum', label: 'Total precipitation', unit: 'mm', total: true },
];
export const variables = metrics.filter(metric => metric.id !== 'balance').map(metric => metric.id);
export const timeZone = 'Asia/Tashkent';

export function archiveURL(locations, year, end = year + '-12-31') {
  return archiveRangeURL(locations, year + '-01-01', end);
}

export function archiveRangeURL(locations, start, end) {
  const params = new URLSearchParams({
    latitude: locations.map(location => location.lat).join(','),
    longitude: locations.map(location => location.lon).join(','),
    start_date: start, end_date: end,
    daily: variables.join(','), models: 'era5', timezone: timeZone,
    cell_selection: 'nearest',
  });
  return 'https://archive-api.open-meteo.com/v1/archive?' + params;
}

export function dailyRows(data, start, end) {
  const daily = data.daily;
  if (!Array.isArray(daily?.time) || variables.some(key => !Array.isArray(daily[key]))) {
    throw new Error('Weather source returned an unexpected format.');
  }
  const indexes = new Map(daily.time.map((date, index) => [date, index]));
  const rows = [];
  const final = new Date(end);
  for (const date = new Date(start); date <= final; date.setUTCDate(date.getUTCDate() + 1)) {
    const day = date.toISOString().slice(0, 10);
    const row = { date: day };
    for (const key of variables) {
      const value = daily[key][indexes.get(day)];
      row[key] = Number.isFinite(value) ? value : null;
    }
    const et = row.et0_fao_evapotranspiration;
    const rainAndSnow = row.precipitation_sum;
    row.balance = et === null || rainAndSnow === null ? null : et - rainAndSnow;
    rows.push(row);
  }
  return rows;
}

export function summarize(rows, metric) {
  const values = rows.map(row => row[metric.id]).filter(Number.isFinite);
  const sum = values.reduce((total, value) => total + value, 0);
  const complete = values.length === rows.length;
  return {
    count: values.length,
    value: values.length && (!metric.total || complete)
      ? (metric.total ? sum : sum / values.length)
      : null,
  };
}

export function grouped(rows, group, metric) {
  const buckets = new Map();
  for (const row of rows) {
    const length = { year: 4, month: 7, day: 10 }[group];
    const date = row.date.slice(0, length);
    if (!buckets.has(date)) buckets.set(date, []);
    buckets.get(date).push(row);
  }
  return Array.from(buckets, ([date, items]) => ({ date, days: items.length, ...summarize(items, metric) }));
}

export function globalAverage(series) {
  return series[0].map(({ date }, index) => {
    const result = { date };
    for (const { id } of metrics) {
      const values = series.map(rows => rows[index]?.[id]);
      result[id] = values.every(Number.isFinite)
        ? values.reduce((total, value) => total + value, 0) / series.length
        : null;
    }
    return result;
  });
}
