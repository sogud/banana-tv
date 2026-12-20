import { setupIssue, usernameOf } from '../../packages/sdk/api.mjs';
import { scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { db, secret, digest, identify, issue, invite, pair, revoke, devices } from './store.mjs';

db.exec(`
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS owners(device TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS provision(device TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS managed(id TEXT PRIMARY KEY,config TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS muted(id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS queries(profile TEXT,q TEXT,t INTEGER,PRIMARY KEY(profile,q));
CREATE TABLE IF NOT EXISTS trials(key TEXT PRIMARY KEY,n INTEGER,until INTEGER);
CREATE TRIGGER IF NOT EXISTS release_device AFTER DELETE ON devices BEGIN
  DELETE FROM owners WHERE device=old.id;
  DELETE FROM provision WHERE device=old.id;
END;
BEGIN IMMEDIATE;
INSERT OR IGNORE INTO provision SELECT id FROM devices WHERE profile='private';
UPDATE devices SET profile='home' WHERE profile='private';
DELETE FROM invites WHERE profile<>'home';
COMMIT;
`);
export const get = (key) =>
  JSON.parse(db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value ?? 'null');
export const put = (key, value) =>
  db.prepare('INSERT OR REPLACE INTO settings VALUES(?,?)').run(key, JSON.stringify(value));
const derive = promisify(scrypt);
async function encode(value) {
  const salt = secret();
  return { salt, hash: (await derive(value, salt, 64, { N: 32768, maxmem: 67108864 })).toString('hex') };
}
async function matches(value, entry) {
  if (typeof value !== 'string' || value.length > 128 || !entry) return false;
  return timingSafeEqual(
    await derive(value, entry.salt, 64, { N: 32768, maxmem: 67108864 }),
    Buffer.from(entry.hash, 'hex'),
  );
}
export function requireThat(ok, status = 400) {
  if (!ok) throw Object.assign(Error('Request rejected'), { status });
}
function throttle(key, max = 6) {
  const now = Date.now();
  db.prepare('DELETE FROM trials WHERE until<=?').run(now);
  const { n } = db
    .prepare('INSERT INTO trials VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET n=n+1 RETURNING n')
    .get(key, now + 300000);
  requireThat(n <= max, 429);
}
const clear = (key) => db.prepare('DELETE FROM trials WHERE key=?').run(key);
const grants = new Map(),
  requests = new Map();
const expires = () => Date.now() + 300000;
const valid = (entry) => entry?.until > Date.now();
export function accessible(device) {
  if (!device.grant) return true;
  const entry = grants.get(device.id);
  if (!valid(entry) || entry.hash !== device.grant) return false;
  entry.until = Date.now() + 1800000;
  return true;
}
export function setupKey() {
  requireThat(!get('account'), 409);
  const value = secret();
  put('provision', { hash: digest(value), until: Date.now() + 900000 });
  return value;
}
function canSetup(device, key) {
  const link = get('provision');
  return (
    !!(device && db.prepare('SELECT 1 FROM provision WHERE device=?').get(device.id)) ||
    !!(valid(link) && typeof key === 'string' && link.hash === digest(key))
  );
}
function resetAccess() {
  grants.clear();
  requests.clear();
  db.exec('DELETE FROM invites;DELETE FROM provision;');
  put('provision', null);
}
export function session(token, grant) {
  const device = identify(token);
  if (!device) return null;
  device.admin = !!db.prepare('SELECT 1 FROM owners WHERE device=?').get(device.id);
  if (grant) {
    device.grant = digest(grant);
    requireThat(accessible(device), 423);
    device.profile = 'private';
  }
  return device;
}
export async function account(action, body, device) {
  const cfg = get('account');
  if (action === 'status') return { initialized: !!cfg, canSetup: !cfg && canSetup(device, body.key) };
  if (action === 'setup' || action === 'login') {
    const username = usernameOf(body.username);
    if (action === 'setup') {
      requireThat(!cfg && canSetup(device, body.key), 403);
      requireThat(!setupIssue(body));
      const next = {
        username,
        password: await encode(body.password),
        pin: await encode(body.pin),
      };
      requireThat(!get('account') && canSetup(device, body.key), 409);
      put('account', next);
      resetAccess();
    } else {
      requireThat(cfg, 409);
      throttle('login', 10);
      requireThat(
        (await matches(body.password, cfg.password)) &&
          cfg.username === username &&
          get('account').password.hash === cfg.password.hash,
        403,
      );
      clear('login');
    }
    if (device) revoke(device.id);
    const result = issue('Web');
    db.prepare('INSERT INTO owners VALUES(?)').run(identify(result.token).id);
    return result;
  }
  if (action === 'pair') {
    throttle('pair', 30);
    requireThat(cfg && /^\d{8}$/.test(body.code), 403);
    const result = pair(String(body.code), 'Android TV');
    requireThat(result, 403);
    return result;
  }
  if (action === 'scan') {
    requireThat(cfg, 409);
    throttle('scan', 30);
    for (const [id, r] of requests) if (!valid(r)) requests.delete(id);
    requireThat(requests.size < 64, 429);
    const id = secret(),
      poll = secret();
    requests.set(id, { poll: digest(poll), until: expires() });
    return { id, poll };
  }
  if (action === 'poll') {
    const r = requests.get(body.id);
    requireThat(valid(r) && digest(String(body.poll)) === r.poll, 410);
    if (!r.approved) return { pending: true };
    requests.delete(body.id);
    return issue('Android TV');
  }
  requireThat(device, 401);
  if (action === 'logout') {
    grants.delete(device.id);
    return { removed: revoke(device.id) };
  }
  if (action === 'lock') {
    grants.delete(device.id);
    return { locked: true };
  }
  if (action === 'unlock') {
    requireThat(cfg, 409);
    throttle('pin');
    requireThat((await matches(body.pin, cfg.pin)) && get('account').pin.hash === cfg.pin.hash, 403);
    clear('pin');
    const grant = secret();
    grants.set(device.id, { hash: digest(grant), until: Date.now() + 1800000 });
    return { grant };
  }
  requireThat(device.admin, 403);
  if (action === 'approve') {
    const r = requests.get(body.id);
    requireThat(valid(r) && !r.approved, 410);
    r.approved = true;
    return { approved: true };
  }
  if (action === 'invite') return { code: invite(), expires: expires() };
  if (action === 'devices')
    return {
      address: process.env.BANANA_LAN_URL,
      username: cfg.username,
      devices: devices().map(({ id, name }) => ({ id, name, current: id === device.id })),
    };
  if (action === 'revoke') {
    requireThat(typeof body.id === 'string' && device.id !== body.id);
    grants.delete(body.id);
    return { removed: revoke(body.id) };
  }
  if (action === 'change') {
    throttle('change');
    requireThat(await matches(body.current, cfg.password), 403);
    requireThat(body.password || body.pin);
    if (body.password && !body.pin) requireThat(!(await matches(body.password, cfg.pin)));
    if (body.pin && !body.password) requireThat(body.pin !== body.current);
    validate(body.password || null, body.pin || null, true);
    const next = { ...cfg };
    if (body.password) next.password = await encode(body.password);
    if (body.pin) next.pin = await encode(body.pin);
    requireThat(
      get('account').password.hash === cfg.password.hash && get('account').pin.hash === cfg.pin.hash,
      409,
    );
    put('account', next);
    resetAccess();
    clear('change');
    clear('pin');
    if (body.password) for (const row of devices()) if (row.id !== device.id) revoke(row.id);
    return { changed: true };
  }
  requireThat(false, 404);
}
function validate(password, pin, optional = false) {
  if (password !== null || !optional)
    requireThat(typeof password === 'string' && password.length >= 8 && password.length <= 128);
  if (pin !== null || !optional) requireThat(typeof pin === 'string' && /^\d{4,8}$/.test(pin));
  requireThat(password !== pin);
}
