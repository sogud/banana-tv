import { readFileSync, writeFileSync, renameSync, statSync } from 'node:fs';
import { verify } from 'node:crypto';

const key = readFileSync(new URL('./catalog.pub', import.meta.url));
export const manifest = JSON.parse(readFileSync(new URL('./manifest.json', import.meta.url)));
export function unpack(envelope, kind) {
  const bytes = Buffer.from(envelope.payload, 'base64');
  if (!verify('sha256', bytes, key, Buffer.from(envelope.signature, 'base64')))
    throw Error('Invalid source signature');
  const data = JSON.parse(bytes);
  if (
    data.kind !== kind ||
    data.schema !== 1 ||
    !Number.isSafeInteger(data.revision) ||
    data.revision < 1 ||
    !/^\d+\.\d+\.\d+$/.test(data.version)
  )
    throw Error('Unsupported source bundle');
  return data;
}
export function readBundle(path) {
  if (statSync(path).size > 8 * 1024 * 1024) throw Error('Source bundle too large');
  const envelope = JSON.parse(readFileSync(path));
  const data = unpack(envelope, 'server');
  const tv = unpack(data.tv, 'tv');
  if (
    data.revision !== tv.revision ||
    data.version !== tv.version ||
    !tv.catalog.sites.length ||
    tv.catalog.sites.length > 500
  )
    throw Error('Invalid TV catalog');
  return { data, envelope };
}
export function atomic(path, data) {
  writeFileSync(path + '.pending', data, { mode: 0o600 });
  renameSync(path + '.pending', path);
}
