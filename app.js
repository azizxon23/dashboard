import { archiveURL, dailyRows, grouped, metrics, summarize, timeZone } from './weather.mjs';

const byId = id => document.getElementById(id);
const form = byId('filters');
const locationSelect = byId('location');
const yearInput = byId('year');
const period = byId('period');
const metricSelect = byId('metric');
const grouping = byId('group');
const exportButton = byId('export');
const status = byId('status');
const today = new Date();
const archiveCutoff = new Date(today.getTime() - 6 * 86400000).toLocaleDateString('sv-SE', { timeZone });
yearInput.max = archiveCutoff.slice(0, 4);
const monthFormat = new Intl.DateTimeFormat('en', { month: 'short', timeZone: 'UTC' });
const format = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
const cache = new Map();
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

function drawChart(points, metric) {
  const chart = byId('chart');
  const values = points.map(point => point.value).filter(Number.isFinite);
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
  chart.replaceChildren(svg);
}

function render() {
  if (!displayed) return;
  const { place, data, rows, source } = displayed;
  const selected = rows.filter(row => {
    const month = Number(row.date.slice(5, 7));
    return period.value === '0' || (period.value === 'growing' ? month >= 4 && month <= 9 : month === Number(period.value));
  });
  displayed.selected = selected;
  const metric = metrics.find(item => item.id === metricSelect.value);
  byId('chart-title').textContent = metric.label + ' (' + metric.unit + ')';
  byId('chart-subtitle').textContent = place.name + ' · ' + yearInput.value;
  const points = grouped(selected, grouping.value, metric);
  drawChart(points, metric);
  const cards = metrics.slice(0, 4).map(item => {
    const { value, count } = summarize(selected, item);
    const card = element('article');
    card.className = 'card';
    card.append(element('small', item.label), element('strong', value === null ? '—' : format.format(value) + ' ' + item.unit),
      element('small', count + ' / ' + selected.length + ' days'));
    return card;
  });
  byId('cards').replaceChildren(...cards);
  const details = byId('values');
  details.hidden = !points.length;
  details.querySelector('tbody').replaceChildren(...points.map(point => {
    const row = element('tr');
    row.append(element('td', point.date), element('td', point.value === null ? 'Unavailable' : format.format(point.value) + ' ' + metric.unit),
      element('td', point.count + ' / ' + point.days));
    return row;
  }));
  status.textContent = selected.length
    ? selected[0].date + ' to ' + selected.at(-1).date + ' · ' + source + ' · ERA5 grid ' + data.latitude + '° N, ' + data.longitude + '° E'
    : 'This period falls outside the available dates.';
  exportButton.disabled = !selected.some(row => variablesAvailable(row));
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
  byId('chart').replaceChildren();
  byId('chart-title').textContent = 'Weather trend';
  byId('chart-subtitle').textContent = '';
  byId('values').hidden = true;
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
    displayed = { place, ...entry, rows };
    render();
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

for (const item of metrics) metricSelect.add(new Option(item.label, item.id));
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
for (const control of [period, metricSelect, grouping]) control.addEventListener('change', render);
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
