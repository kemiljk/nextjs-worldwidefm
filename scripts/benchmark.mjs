// Run with Node 26. Copy this file to another checkout to compare the same fixtures.
import {
  parseLondonDateTime,
  formatLondonBroadcastTime,
  getRollingUkWeek,
} from '../lib/date-utils.ts';
import { buildSearchRegex } from '../lib/search-query.ts';
import { createHash } from 'node:crypto';

const pad = n => String(n).padStart(2, '0');
const cards = Array.from({ length: 100 }, (_, n) => [
  `2026-${pad(1 + (n % 12))}-${pad(1 + (n % 28))}`,
  `${pad(6 + (n % 18))}:30`,
]);
const titles = Array.from(
  { length: 5000 },
  (_, n) =>
    `${n % 17 ? 'Worldwide FM Breakfast' : 'Gilles Peterson'} with Guests and Friends • Live in London • Episode ${n}`
);
const query = buildSearchRegex('Gilles Peterson');
const matcher = new RegExp(query.$regex, query.$options);
function measure(label, fn) {
  const expected = JSON.stringify(fn());
  const samples = [];
  for (let trial = 0; trial < 11; trial++) {
    let count = 0,
      result;
    const start = performance.now();
    do {
      result = fn();
      count++;
    } while (performance.now() - start < 40);
    samples.push((performance.now() - start) / count);
    if (JSON.stringify(result) !== expected) throw Error(label);
  }
  const median = samples.slice(2).sort((a, b) => a - b)[4];
  console.log(
    label,
    median.toFixed(4),
    'ms',
    createHash('sha256').update(expected).digest('hex').slice(0, 12)
  );
}
measure('100 archive times', () =>
  cards.map(([day, time]) => formatLondonBroadcastTime(parseLondonDateTime(day, time)))
);
measure('London spring gap', () => parseLondonDateTime('2026-03-29', '01:30'));
measure('Rolling week', () => getRollingUkWeek(new Date('2026-03-29T23:30:00Z')));
measure('5,000 title matches (local JS)', () => titles.filter(title => matcher.test(title)));
