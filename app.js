import { archiveURL, districtAverage, dailyRows, grouped, metrics, summarize, timeZone } from './weather.mjs';

const byId = id => document.getElementById(id);
const form = byId('filters');
const locationSelect = byId('location');
const yearInput = byId('year');
const period = byId('period');
const comparison = byId('comparison');
const chartMetrics = metrics.slice(0, 4);
const grouping = byId('group');
const exportButton = byId('export');
const status = byId('status');
const today = new Date();
const archiveCutoff = new Date(today.getTime() - 6 * 86400000).toLocaleDateString('sv-SE', { timeZone });
yearInput.max = archiveCutoff.slice(0, 4);
const monthFormat = new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' });
const format = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const cache = new Map();
const benchmarkCache = new Map();
let places = [];
let displayed = null;
let selection = 0;

function element(name, content) {
  const node = document.createElement(name);
  if (content !== undefined) node.textContent = content;
  return node;
}

function svgNode(name, attributes, content) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (content !== undefined) node.textContent = content;
  return node;
}

async function json(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(25000) });
  if (!response.ok) throw new Error('Data request failed (' + response.status + ').');
  return response.json();
}

function choose(id) {
  locationSelect.value = id;
  refresh();
}

function drawMap(boundaries) {
  const geometries = boundaries.features.map(feature => feature.geometry.geometries.flatMap(g => g.coordinates));
  const vertices = geometries.flat(3);
  const bounds = [0, 1].map(axis => {
    const values = vertices.map(point => point[axis]);
    return [Math.min(...values), Math.max(...values)];
  });
  const [[west, east], [south, north]] = bounds;
  const cosine = Math.cos(south * Math.PI / 180);
  const spanX = (east - west) * cosine;
  const spanY = north - south;
  const scale = Math.min(330 / spanX, 308 / spanY);
  const x = lon => ((lon - west) * cosine - spanX / 2) * scale + 185;
  const y = lat => ((north - lat) - spanY / 2) * scale + 171;
  const svg = svgNode('svg', { viewBox: '0 0 370 342', class: 'map-svg', 'aria-label': 'Interactive map of Tashkent city districts' });
  const legend = element('ol');
  legend.className = 'legend';
  const labels = [];
  geometries.forEach((polygons, index) => {
    const place = places[index + 1];
    const d = polygons.flatMap(polygon => polygon.map(ring => ring.map(([lon, lat], i) =>
      (i ? 'L' : 'M') + x(lon).toFixed(2) + ',' + y(lat).toFixed(2)).join('') + 'Z')).join('');
    const shape = svgNode('path', { d, class: 'district', 'fill-rule': 'evenodd', 'data-place': place.id });
    shape.append(svgNode('title', {}, place.name));
    shape.addEventListener('click', () => choose(place.id));
    svg.append(shape);
    labels.push(svgNode('text', { x: x(place.lon), y: y(place.lat), class: 'map-number' }, index + 1));
    const item = element('li');
    const button = element('button');
    button.type = 'button';
    button.dataset.place = place.id;
    button.setAttribute('aria-pressed', 'false');
    button.append(element('span', index + 1), place.name);
    button.addEventListener('click', () => choose(place.id));
    item.append(button);
    legend.append(item);
  });
  svg.append(...labels);
  byId('map').replaceChildren(svg, legend);
}

function markLocation() {
  for (const node of document.querySelectorAll('[data-place]')) {
    const active = node.dataset.place === locationSelect.value;
    node.classList.toggle('active', active);
    if (node.tagName === 'BUTTON') node.setAttribute('aria-pressed', String(active));
  }
}

function drawChart(chart, points, metric, benchmark) {
  const values = [...points, ...benchmark].map(point => point.value).filter(Number.isFinite);
  if (!values.length) {
    chart.replaceChildren(element('p', 'No values are available for this selection.'));
    return;
  }
  const monthly = grouping.value === 'month';
  const bar = metric.total && monthly;
  const width = 720;
  const left = 63, right = 696, top = 22, bottom = 241;
  const minimum = (bar ? Math.min(0, ...values) : Math.min(...values));
  const maximum = (bar ? Math.max(0, ...values) : Math.max(...values));
  const padding = (maximum - minimum || 1) * 0.08;
  const low = bar && minimum === 0 ? 0 : minimum - padding;
  const high = maximum + padding;
  const step = (right - left) / (bar ? points.length : Math.max(points.length - 1, 1));
  const x = index => bar ? left + (index + 0.5) * step : points.length === 1 ? (left + right) / 2 : left + index * step;
  const y = value => bottom - (value - low) / (high - low) * (bottom - top);
  const svg = svgNode('svg', {
    class: 'chart-svg', viewBox: '0 0 ' + width + ' 280', role: 'img',
    'aria-label': metric.label + ' (' + metric.unit + '). Exact values are available in the chart data table.',
  });
  const add = (tag, attributes, content) => {
    const node = svgNode(tag, attributes, content);
    svg.append(node);
    return node;
  };
  for (let i = 0; i <= 4; i++) {
    const value = low + (high - low) * i / 4;
    add('line', { x1: left, x2: right, y1: y(value), y2: y(value), class: 'grid' });
    add('text', { x: left - 9, y: y(value) + 4, 'text-anchor': 'end', class: 'axis' }, format.format(value));
  }
  let path = '';
  let connected = false;
  points.forEach((point, index) => {
    if (monthly || index % Math.max(1, Math.ceil(points.length / 7)) === 0) {
      const text = monthly ? monthFormat.format(new Date(point.date + '-01')) : point.date.slice(5);
      add('text', { x: x(index), y: 265, 'text-anchor': 'middle', class: 'axis' }, text);
    }
    if (point.value === null) {
      connected = false;
      return;
    }
    const at = y(point.value);
    if (bar) {
      const base = y(0);
      const rect = add('rect', { x: x(index) - step * .31, y: Math.min(at, base), width: step * .62, height: Math.max(.7, Math.abs(base - at)), rx: 3, class: 'bar' });
      rect.append(svgNode('title', {}, point.date + ' · ' + format.format(point.value) + ' ' + metric.unit));
    } else {
      path += (connected ? 'L' : 'M') + x(index) + ',' + at;
      connected = true;
      if (monthly || points[index - 1]?.value == null || points[index + 1]?.value == null) {
        const dot = add('circle', { cx: x(index), cy: at, r: 3.3, class: 'point' });
        dot.append(svgNode('title', {}, point.date + ' · ' + format.format(point.value) + ' ' + metric.unit));
      }
    }
  });
  if (!bar) add('path', { d: path, class: 'trace' });
  if (benchmark.length) {
    let line = '';
    let previous = false;
    benchmark.forEach((point, index) => {
      if (point.value === null) {
        previous = false;
        return;
      }
      const at = y(point.value);
      line += (previous ? 'L' : 'M') + x(index) + ',' + at;
      previous = true;
      if (monthly || benchmark[index - 1]?.value == null || benchmark[index + 1]?.value == null) {
        add('circle', { cx: x(index), cy: at, r: 4, class: 'benchmark-point' });
      }
    });
    add('path', { d: line, class: 'benchmark-line' });
  }
  chart.replaceChildren(svg);
}

function render() {
  if (!displayed) return;
  const { place, data, rows, source, benchmarkRows } = displayed;
  const inPeriod = row => {
    const month = Number(row.date.slice(5, 7));
    return period.value === '0' || (period.value === 'growing' ? month >= 4 && month <= 9 : month === Number(period.value));
  };
  const selected = rows.filter(inPeriod);
  const benchmark = (benchmarkRows ?? []).filter(inPeriod);
  displayed.selected = selected;
  const legend = byId('chart-legend');
  legend.replaceChildren(element('span', place.name));
  if (benchmark.length) {
    const label = element('span', 'Tashkent district average');
    label.className = 'benchmark-key';
    legend.append(label);
  }
  const cards = chartMetrics.map(metric => {
    const { value, count } = summarize(selected, metric);
    const card = element('article');
    card.className = 'card';
    card.append(element('small', metric.label), element('strong', valueText(value, metric)),
      element('small', count + ' / ' + selected.length + ' days'));
    return card;
  });
  byId('cards').replaceChildren(...cards);
  const openCharts = Array.from(byId('charts').querySelectorAll('details'), details => details.open);
  byId('charts').replaceChildren(...chartMetrics.map((metric, index) =>
    metricChart(metric, selected, benchmark, openCharts[index])));
  status.textContent = selected.length
    ? selected[0].date + ' to ' + selected.at(-1).date + ' · ' + source + ' · ERA5 grid ' + data.latitude + '° N, ' + data.longitude + '° E'
    : 'This period falls outside the available dates.';
  exportButton.disabled = !selected.some(row => variablesAvailable(row));
}

function valueText(value, metric, missing = '—') {
  return value === null ? missing : format.format(value) + ' ' + metric.unit;
}

function metricChart(metric, selected, benchmark, open) {
  const section = element('article');
  section.className = 'panel analysis';
  const chart = element('div');
  const points = grouped(selected, grouping.value, metric);
  const comparisonPoints = grouped(benchmark, grouping.value, metric);
  drawChart(chart, points, metric, comparisonPoints);

  const details = element('details');
  details.hidden = !points.length;
  details.open = open ?? false;
  const frame = element('div');
  frame.className = 'table-frame';
  const table = element('table');
  const labels = ['Period', 'Selected location', 'Days covered'];
  if (comparisonPoints.length) labels.push('District average', 'Average days covered');
  const header = table.createTHead().insertRow();
  for (const label of labels) {
    const cell = element('th', label);
    cell.scope = 'col';
    header.append(cell);
  }
  const body = table.createTBody();
  points.forEach((point, index) => {
    const row = body.insertRow();
    row.append(element('td', point.date), element('td', valueText(point.value, metric, 'Unavailable')),
      element('td', point.count + ' / ' + point.days));
    if (comparisonPoints.length) {
      const other = comparisonPoints[index];
      row.append(element('td', valueText(other.value, metric, 'Unavailable')),
        element('td', other.count + ' / ' + other.days));
    }
  });
  frame.append(table);
  details.append(element('summary', 'View chart data'), frame);
  section.append(element('h3', metric.label + ' (' + metric.unit + ')'), chart, details);
  return section;
}

async function loadBenchmark(year, end) {
  const districts = places.slice(1);
  const entries = districts.map(place => cache.get(place.id + ':' + year)?.data);
  const data = entries.every(Boolean) ? entries : await json(archiveURL(districts, year, end));
  if (!Array.isArray(data) || data.length !== districts.length) {
    throw new Error('The archive did not return all 12 districts.');
  }
  const rows = districtAverage(data.map(entry => dailyRows(entry, year + '-01-01', end)));
  data.forEach((entry, index) => {
    const key = districts[index].id + ':' + year;
    if (!cache.has(key)) cache.set(key, { data: entry, source: 'Open-Meteo archive' });
  });
  return rows;
}

async function updateComparison() {
  const current = displayed;
  const note = byId('comparison-status');
  note.replaceChildren();
  if (!current) return;
  if (comparison.value === 'none') {
    current.benchmarkRows = null;
    render();
    return;
  }
  const { year, end } = current;
  let request = benchmarkCache.get(year);
  if (!request) {
    request = loadBenchmark(year, end);
    benchmarkCache.set(year, request);
  }
  note.textContent = 'Loading the Tashkent district average…';
  try {
    const rows = await request;
    if (displayed !== current || comparison.value === 'none') return;
    current.benchmarkRows = rows;
    note.replaceChildren();
    render();
  } catch {
    if (benchmarkCache.get(year) === request) benchmarkCache.delete(year);
    if (displayed !== current || comparison.value === 'none') return;
    const retry = element('button', 'Retry');
    retry.type = 'button';
    retry.addEventListener('click', updateComparison);
    note.replaceChildren('District average unavailable. ', retry);
  }
}

function variablesAvailable(row) {
  return metrics.some(metric => row[metric.id] !== null);
}

async function refresh() {
  const turn = ++selection;
  displayed = null;
  markLocation();
  exportButton.disabled = true;
  byId('cards').replaceChildren();
  for (const id of ['charts', 'chart-legend', 'comparison-status']) byId(id).replaceChildren();
  const year = yearInput.valueAsNumber;
  if (!yearInput.validity.valid || !Number.isInteger(year)) {
    status.textContent = 'Enter a year from 1940 through ' + yearInput.max + '.';
    return;
  }
  const place = places.find(item => item.id === locationSelect.value);
  if (!place) return;
  status.textContent = 'Loading weather for ' + place.name + '…';
  const key = place.id + ':' + year;
  try {
    const end = year < Number(archiveCutoff.slice(0, 4)) ? year + '-12-31' : archiveCutoff;
    let entry = cache.get(key);
    if (!entry) {
      if (year === 2025) {
        const snapshot = await json('data/weather-2025.json').catch(() => null);
        if (snapshot) {
          for (const [id, data] of Object.entries(snapshot)) cache.set(id + ':2025', { data, source: 'Archived snapshot' });
        }
      }
      entry = cache.get(key);
      if (!entry) {
        entry = { data: await json(archiveURL([place], year, end)), source: 'Open-Meteo archive' };
        cache.set(key, entry);
      }
    }
    if (turn !== selection) return;
    const rows = dailyRows(entry.data, year + '-01-01', end);
    displayed = { place, ...entry, rows, year, end };
    render();
    updateComparison();
  } catch (error) {
    if (turn !== selection) return;
    status.replaceChildren('Weather unavailable: ' + error.message + ' ');
    const retry = element('button', 'Retry');
    retry.type = 'button';
    retry.addEventListener('click', refresh);
    status.append(retry);
  }
}

function exportCsv() {
  const { place, data, selected, source } = displayed;
  const ids = metrics.map(metric => metric.id);
  const headers = ['date', 'location_id', 'location', 'point_latitude', 'point_longitude', 'grid_latitude', 'grid_longitude', 'timezone', 'dataset', 'delivery', ...metrics.map(metric =>
    metric.id + '_' + ({ '°C': 'c', '%': 'pct', 'km/h': 'kmh', mm: 'mm' }[metric.unit]))];
  const records = selected.map(row => [row.date, place.id, place.name, place.lat, place.lon,
    data.latitude, data.longitude, timeZone, 'Open-Meteo ERA5', source,
    ...ids.map(id => row[id] === null ? '' : Math.round(row[id] * 10000) / 10000)]);
  const escape = cell => '"' + String(cell).replaceAll('"', '""') + '"';
  const blob = new Blob([[headers, ...records].map(record => record.map(escape).join(',')).join('\r\n') + '\r\n'], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = element('a');
  link.href = url;
  link.download = 'tashkent-' + place.id + '-' + yearInput.value + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

for (let month = 1; month <= 12; month++) {
  const label = new Date(Date.UTC(2020, month - 1, 1)).toLocaleString('en', { month: 'long', timeZone: 'UTC' });
  period.add(new Option(label, month));
}
form.addEventListener('submit', event => {
  event.preventDefault();
  refresh();
});
locationSelect.addEventListener('change', refresh);
yearInput.addEventListener('change', refresh);
comparison.addEventListener('change', updateComparison);
for (const control of [period, grouping]) control.addEventListener('change', render);
exportButton.addEventListener('click', exportCsv);

try {
  const [locations, boundaries] = await Promise.all([json('data/locations.json'), json('data/districts.geojson')]);
  places = locations;
  for (const place of places.slice(1)) locationSelect.add(new Option(place.name, place.id));
  drawMap(boundaries);
  refresh();
} catch (error) {
  status.textContent = 'Dashboard files could not be loaded. Open this dashboard through an HTTP server and reload. ' + error.message;
}
