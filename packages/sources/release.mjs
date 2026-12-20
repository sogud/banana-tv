import { cmsId } from './direct.mjs';
import { readFileSync, existsSync } from 'node:fs';
import { sign } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { manifest, atomic, unpack, readBundle } from './bundle.mjs';
const [dir, publicCatalog, destination] = process.argv.slice(2);
if (!dir || !publicCatalog) throw Error('Expected private config directory and public TV catalog');
const output = destination || fileURLToPath(new URL('./catalog.bundle', import.meta.url));
const read = (path) => JSON.parse(readFileSync(path));
const key = readFileSync(resolve(dir, 'catalog-signing.pem'));
const config = read(resolve(dir, 'sources.json'));
const providers = read(resolve(dir, 'providers.json'));
const catalog = read(publicCatalog);
const keys = new Set(catalog.sites.map((s) => s.key));
if (
  !keys.size ||
  keys.size !== catalog.sites.length ||
  keys.size > 500 ||
  catalog.sites.some((s) => !s.key || !s.api) ||
  providers.some((p) => !keys.has(p.site))
)
  throw Error('Incompatible TV catalog');
if (!config.sources.length || !config.profiles.includes('home') || !providers.length)
  throw Error('Expected source inventory');
const ids = new Set();
for (const s of [...config.sources, ...providers]) {
  if (ids.has(s.id) || !s.id || !s.name) throw Error('Invalid or duplicate source');
  ids.add(s.id);
}
function seal(kind, body) {
  const bytes = Buffer.from(JSON.stringify({ ...manifest, kind, ...body }));
  const result = {
    payload: bytes.toString('base64'),
    signature: sign('sha256', bytes, key).toString('base64'),
  };
  unpack(result, kind);
  return result;
}
if (existsSync(output) && readBundle(output).data.revision >= manifest.revision)
  throw Error('Increase manifest revision before releasing');
// Only the reviewed direct catalog crosses the Web/TV trust boundary.
const live = new Set((process.env.BANANA_TV_IDS || '').split(',').filter(Boolean));
const tvProviders = new Set(providers.filter((p) => live.has(p.id)).map((p) => p.site));
const direct = [];
for (const site of catalog.sites) {
  if (site.type === 3 && tvProviders.has(site.key)) direct.push(site);
  if (site.type !== 1) continue;
  const id = cmsId(site.key);
  const source = config.sources.find(
    (s) => s.id === id && s.type === 'cms' && !s.disabled && s.profiles.join() === 'home',
  );
  if (source && (!live.size || live.has(id)) && [source.url, source.migratedFrom].includes(site.api))
    direct.push({ ...site, api: source.url });
}
if (!direct.length) throw Error('No compatible direct sources');
const tv = seal('tv', { catalog: { ...catalog, sites: direct } });
const bundle = JSON.stringify(seal('server', { config, providers, tv }));
if (Buffer.byteLength(bundle) > 8 * 1024 * 1024) throw Error('Bundle too large');
atomic(output, bundle);
console.log('Signed', manifest.version, manifest.revision, ids.size, 'sources', direct.length, 'TV sites');
