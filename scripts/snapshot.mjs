import { readFile, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { archiveURL, dailyRows } from '../weather.mjs';

const year = Number(process.argv[2] ?? 2025);
if (!Number.isInteger(year) || year < 1940 || year >= new Date().getFullYear()) {
  throw new Error('Supply a completed ERA5 calendar year from 1940 onward.');
}
const locations = JSON.parse(await readFile(new URL('../data/locations.json', import.meta.url)));
const { stdout } = await promisify(execFile)('curl', [
  '-fsSL', '--max-time', '90', '--retry', '2', archiveURL(locations, year),
], { maxBuffer: 5_000_000 });
const entries = JSON.parse(stdout);
if (!Array.isArray(entries) || entries.length !== locations.length) {
  throw new Error('Open-Meteo did not return every requested location.');
}
const snapshot = Object.fromEntries(locations.map(({ id }, index) => {
  const entry = entries[index];
  if (dailyRows(entry, year + '-01-01', year + '-12-31').some(row => Object.values(row).includes(null))) {
    throw new Error('Incomplete weather record for ' + id);
  }
  return [id, entry];
}));
await writeFile(new URL('../data/weather-' + year + '.json', import.meta.url), JSON.stringify(snapshot) + '\n');
console.log('Saved complete ' + year + ' weather for ' + locations.length + ' locations.');
