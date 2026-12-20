// Coalesce simultaneous requests. Short-lived catalog entries contain only
// source rows, never progress, private grants or device-specific selections.
const recent = new Map();
export function clearRecent() {
  recent.clear();
}
export function reuse(key, ms, load, staleMs = 0) {
  const old = recent.get(key);
  if (old && old.until > Date.now()) return old.promise;
  if (staleMs && old && Date.now() < old.until + staleMs) {
    // A slow provider should not hold up a recently viewed landing page.
    if (!old.refreshing) {
      old.refreshing = true;
      Promise.resolve()
        .then(load)
        .then(
          (value) => {
            old.promise = Promise.resolve(value);
            old.until = Date.now() + ms;
          },
          () => {},
        )
        .finally(() => {
          old.refreshing = false;
        });
    }
    return old.promise;
  }
  if (recent.size >= 64) recent.delete(recent.keys().next().value);
  const entry = { until: Infinity };
  recent.set(key, entry);
  entry.promise = Promise.resolve()
    .then(load)
    .then(
      (result) => {
        entry.until = Date.now() + ms;
        if (!ms && recent.get(key) === entry) recent.delete(key);
        return result;
      },
      (error) => {
        if (recent.get(key) === entry) recent.delete(key);
        throw error;
      },
    );
  return entry.promise;
}
