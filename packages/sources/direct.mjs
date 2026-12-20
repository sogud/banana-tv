import { createHash } from 'node:crypto';
import { unpack } from './bundle.mjs';

export const cmsId = key => 'cms-' + createHash('sha256').update(key).digest('hex').slice(0, 14);

// Bind remote item IDs only to sites actually distributed in the signed TV package.
let previous, mapping;
export function directSites(bundle, sources) {
  if (!bundle) return new Map();
  if (previous !== bundle) {
    const sites = unpack(bundle, 'tv').catalog.sites;
    const plugins = new Set(sites.filter(s => s.type === 3 && s.searchable !== 0).map(s => s.key));
    const cms = new Map(sites.filter(s => s.type === 1).map(s => [cmsId(s.key), s]));
    mapping = new Map();
    for (const s of sources) {
      if (s.disabled || s.profiles.join() !== 'home') continue;
      if (s.type === 'provider' && plugins.has(s.site)) mapping.set(s.id, s.site);
      const match = cms.get(s.id);
      if (s.type === 'cms' && match && match.api === s.url) mapping.set(s.id, match.key);
    }
    previous = bundle;
  }
  return mapping;
}
