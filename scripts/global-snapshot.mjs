import { readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { archiveRangeURL, dailyRows, globalAverage } from '../weather.mjs';

const year = Number(process.argv[2] ?? 2025);
if (!Number.isInteger(year) || year < 1940 || year >= new Date().getFullYear()) {
  throw new Error('Supply a completed ERA5 calendar year from 1940 onward.');
}
const start = year + '-01-01';
const end = year + '-12-31';
const points = JSON.parse(await readFile(new URL('../data/global-points.json', import.meta.url)));
const { stdout } = await promisify(execFile)('curl', [
  '-fsSL', '--max-time', '90', '--retry', '2', archiveRangeURL(points, start, end),
], { maxBuffer: 12_000_000 });
const entries = JSON.parse(stdout);
if (!Array.isArray(entries) || entries.length !== points.length) {
  throw new Error('Incomplete global sample.');
}
const rows = globalAverage(entries.map(entry => dailyRows(entry, start, end)));
if (rows.some(row => Object.values(row).includes(null))) throw new Error('Incomplete global record.');
await writeFile(new URL('../data/global-' + year + '.json', import.meta.url), JSON.stringify(rows) + '\n');
console.log('Saved ' + rows.length + ' days from ' + points.length + ' global land points.');
