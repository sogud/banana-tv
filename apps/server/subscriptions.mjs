// Local maintenance only. No media URLs or provider credentials in the report.
import { setTimeout as delay } from 'node:timers/promises';
import { subscriptions } from '../../packages/sources/index.mjs';

async function inspect(source) {
  const base = { id: source.id, type: source.type };
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const { items } = await source.inspect();
      const origins = new Set();
      for (const item of items)
        for (const ep of item.episodes)
          for (const line of ep.lines) {
            const url = URL.parse(line.url);
            if (url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password)
              origins.add(url.origin);
          }
      if (!items.length || !origins.size) throw Error('Empty');
      return { ...base, attempt, count: items.length, origins: [...origins] };
    } catch (error) {
      if (attempt === 1) {
        await delay(1000);
        continue;
      }
      const reason = /^HTTP \d{3}$/.test(error.message)
        ? error.message
        : error.name === 'TimeoutError'
          ? 'timeout'
          : error.message === 'Empty'
            ? 'no_media'
            : error.name === 'TypeError'
              ? 'network'
              : 'invalid_response';
      return { ...base, attempt, count: 0, reason };
    }
  }
}
const queue = subscriptions();
const results = [];
async function worker() {
  while (queue.length) results.push(await inspect(queue.shift()));
}
await Promise.all(Array.from({ length: 4 }, worker));
process.stdout.write(JSON.stringify(results));
