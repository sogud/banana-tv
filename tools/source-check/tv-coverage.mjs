// Run against an isolated provider emulator loaded with the same signed TV sites.
// Report omissions explicitly. A provider bridge check is not a physical TV playback test.
import { readBundle } from '../../packages/sources/bundle.mjs';
import { directSites } from '../../packages/sources/direct.mjs';
import { provider } from '../../packages/sources/provider.mjs';
import { publicMedia } from '../../packages/sources/index.mjs';
import { verifyProvider } from './provider-check.mjs';

const { config, providers, tv, revision } = readBundle(process.env.BANANA_BUNDLE).data;
const sources = [...config.sources, ...providers.map(p => ({...p, type:'provider', profiles:['home']}))];
const sites = directSites(tv, sources);
const report = row => console.log(JSON.stringify({revision,...row}));
const alternate = process.argv.includes('--alternate');
const selected = new Set(process.argv.slice(2).filter(id => id !== '--alternate'));
for (const source of sources) {
  const { id, type } = source;
  if (selected.size && !selected.has(id)) continue;
  const site = sites.get(id);
  if (!site) {
    const reason = source.disabled ? 'disabled' : !source.profiles.includes('home') ? 'restricted'
      : type === 'provider' ? 'not-in-tv-bundle' : type === 'm3u' ? 'live' : 'not-on-demand';
    report({id,type,reason});
    continue;
  }
  const adapter = provider({site},publicMedia);
  const check = await verifyProvider({id,site,type:'provider',adapter,browse:adapter.browse}, alternate);
  report({...check,type});
}
