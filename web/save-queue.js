// Saves that replace a whole list on the upload service (the goals), sent one at a time in the
// order they were asked for. Two quick changes would otherwise race: if the older reply landed
// last, it would put the older list back on the page, and the next save would then drop the lost
// goal on the service for good.
//
// While one save is on its way, newer ones wait. Each save carries the whole list, so of the
// saves waiting for the same key (profile), only the newest is sent. Every result says whether
// it's still `current`: false once a newer save for that key has been asked for, whose own reply
// is the one to show.

/**
 * `send(job)` makes the request and returns a promise of its reply. Returns `save(key, job)`,
 * which resolves to `{ reply, current }`, `{ error, current }`, or `{ skipped: true }` when a
 * newer save for the same key was sent instead.
 */
export function saveQueue(send) {
  let tail = Promise.resolve();
  let asked = 0;
  const newest = new Map(); // key -> number of the newest save asked for
  return (key, job) => {
    const n = ++asked;
    newest.set(key, n);
    const current = () => newest.get(key) === n;
    tail = tail.then(async () => {
      if (!current()) return { skipped: true };
      try {
        const reply = await send(job);
        return { reply, current: current() };
      } catch (error) {
        return { error, current: current() };
      }
    });
    return tail;
  };
}
