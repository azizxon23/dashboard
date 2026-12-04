import { archiveRangeURL, globalAverage, dailyRows, grouped, metrics, summarize, timeZone } from './weather.mjs?v=5de2e65';

const byId = id => document.getElementById(id);
const form = byId('filters');
const locationSelect = byId('location');
const mode = byId('period-mode');
const startInput = byId('start');
const endInput = byId('end');
const monthInput = byId('single-month');
const monthYear = byId('month-year');
const chartMetrics = metrics.slice(0, 4);
const grouping = byId('group');
const exportButton = byId('export');
const status = byId('status');
const today = new Date();
const archiveCutoff = new Date(today.getTime() - 6 * 86400000).toLocaleDateString('sv-SE', { timeZone });
for (const input of [startInput, endInput]) {
  input.min = '1940-01-01';
  input.max = archiveCutoff;
}
monthYear.max = archiveCutoff.slice(0, 4);
let applied = { start: startInput.value, end: endInput.value };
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
  const coarse = grouping.value !== 'day';
  const bar = metric.total && coarse && points.length <= 24;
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
    if (index % Math.max(1, Math.ceil(points.length / 8)) === 0) {
      const label = grouping.value === 'month'
        ? monthFormat.format(new Date(point.date + '-01')) + (points[0].date.slice(0, 4) === points.at(-1).date.slice(0, 4) ? '' : ' ' + point.date.slice(2, 4))
        : grouping.value === 'year' ? point.date : point.date.slice(5);
      add('text', { x: x(index), y: 265, 'text-anchor': 'middle', class: 'axis' }, label);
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
      if ((coarse && points.length <= 24) || points[index - 1]?.value == null || points[index + 1]?.value == null) {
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
      if ((coarse && points.length <= 24) || benchmark[index - 1]?.value == null || benchmark[index + 1]?.value == null) {
        add('circle', { cx: x(index), cy: at, r: 4, class: 'benchmark-point' });
      }
    });
    add('path', { d: line, class: 'benchmark-line' });
  }
  chart.replaceChildren(svg);
}

function render() {
  if (!displayed) return;
  const { place, data, rows: selected, source, benchmarkRows: benchmark = [] } = displayed;
  displayed.selected = selected;
  const legend = byId('chart-legend');
  legend.replaceChildren(element('span', place.name));
  if (benchmark.length) {
    const label = element('span', 'Estimated global land average');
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
  if (comparisonPoints.length) labels.push('Global land average', 'Average days covered');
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

let globalPoints;
let globalSnapshot;
let localSnapshot;

async function loadBenchmark(start, end) {
  if (start >= '2025-01-01' && end <= '2025-12-31') {
    globalSnapshot ??= await json('data/global-2025.json').catch(() => null);
    if (globalSnapshot) return globalSnapshot.filter(row => row.date >= start && row.date <= end);
  }
  globalPoints ??= await json('data/global-points.json');
  // Keep responses bounded for multi-year selections.
  const rows = [];
  for (let from = start; from <= end;) {
    const year = Number(from.slice(0, 4));
    const through = end < year + '-12-31' ? end : year + '-12-31';
    const entries = await json(archiveRangeURL(globalPoints, from, through));
    if (!Array.isArray(entries) || entries.length !== globalPoints.length) {
      throw new Error('Incomplete global land sample.');
    }
    rows.push(...globalAverage(entries.map(entry => dailyRows(entry, from, through))));
    from = (year + 1) + '-01-01';
  }
  return rows;
}

async function updateComparison() {
  const current = displayed;
  const note = byId('comparison-status');
  const { start, end } = current;
  const key = start + ':' + end;
  let request = benchmarkCache.get(key);
  if (!request) {
    request = loadBenchmark(start, end);
    benchmarkCache.set(key, request);
  }
  note.textContent = 'Loading the global land average…';
  try {
    const rows = await request;
    if (displayed !== current) return;
    current.benchmarkRows = rows;
    note.replaceChildren();
    render();
  } catch {
    if (benchmarkCache.get(key) === request) benchmarkCache.delete(key);
    if (displayed !== current) return;
    const retry = element('button', 'Retry');
    retry.type = 'button';
    retry.addEventListener('click', updateComparison);
    note.replaceChildren('Global land average unavailable. ', retry);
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
  const { start, end } = applied;
  const place = places.find(item => item.id === locationSelect.value);
  if (!place) return;
  status.textContent = 'Loading weather for ' + place.name + '…';
  const key = place.id + ':' + start + ':' + end;
  try {
    let entry = cache.get(key);
    if (!entry && start >= '2025-01-01' && end <= '2025-12-31') {
      localSnapshot ??= await json('data/weather-2025.json').catch(() => null);
      if (localSnapshot?.[place.id]) entry = { data: localSnapshot[place.id], source: 'Archived snapshot' };
    }
    if (!entry) entry = { data: await json(archiveRangeURL([place], start, end)), source: 'Open-Meteo archive' };
    cache.set(key, entry);
    if (turn !== selection) return;
    const rows = dailyRows(entry.data, start, end);
    displayed = { place, ...entry, rows, start, end };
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
  link.download = 'tashkent-' + place.id + '-' + displayed.start + '-to-' + displayed.end + '.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

for (let month = 1; month <= 12; month++) {
  const label = new Date(Date.UTC(2020, month - 1, 1)).toLocaleString('en', { month: 'long', timeZone: 'UTC' });
  monthInput.add(new Option(label, String(month).padStart(2, '0')));
}

function setMode() {
  const single = mode.value === 'month';
  byId('range-fields').hidden = single;
  byId('month-fields').hidden = !single;
  startInput.disabled = endInput.disabled = single;
  monthInput.disabled = monthYear.disabled = !single;
}

mode.addEventListener('change', () => {
  if (mode.value === 'month') {
    monthYear.value = applied.start.slice(0, 4);
    monthInput.value = applied.start.slice(5, 7);
  }
  setMode();
});
form.addEventListener('submit', event => {
  event.preventDefault();
  let start = startInput.value;
  let end = endInput.value;
  if (mode.value === 'month') {
    start = monthYear.value + '-' + monthInput.value + '-01';
    end = new Date(Date.UTC(monthYear.valueAsNumber, Number(monthInput.value), 0)).toISOString().slice(0, 10);
    if (start > archiveCutoff) {
      status.textContent = 'Choose a month starting on or before ' + archiveCutoff + '.';
      return;
    }
    if (end > archiveCutoff) end = archiveCutoff;
    startInput.value = start;
    endInput.value = end;
  }
  if (start > end) {
    status.textContent = 'Choose an end date on or after the start date.';
    return;
  }
  applied = { start, end };
  const longRange = new Date(end) - new Date(start) >= 366 * 86400000;
  grouping.querySelector('[value="day"]').disabled = longRange;
  if (mode.value === 'month') grouping.value = 'day';
  if (longRange && grouping.value === 'day') grouping.value = 'month';
  refresh();
});
locationSelect.addEventListener('change', refresh);
grouping.addEventListener('change', render);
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
