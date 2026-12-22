/**
 * Callbacks run one at a time per key, in the order they were asked for. For
 * check-then-act sequences MongoDB cannot guard here: a standalone 4.4 has no
 * multi-document transactions.
 *
 * Each call to `keyedLock` is a lock of its own, with its own keys.
 *
 * PER-PROCESS ONLY: the map lives in one Node process's memory and coordinates
 * nothing beyond it. That is enough while the API runs as one process; a second
 * one would need a distributed lock or a replica-set transaction.
 */
export const keyedLock = () => {
  const tails = new Map<string, Promise<void>>()
  return <T>(key: string, fn: () => Promise<T>): Promise<T> => {
    const run = (tails.get(key) ?? Promise.resolve()).then(fn)
    // Settle the chain whether fn resolved or threw, so one failure never wedges
    // every later call for the key.
    const tail = run.then(() => undefined, () => undefined)
    tails.set(key, tail)
    void tail.finally(() => { if (tails.get(key) === tail) tails.delete(key) })
    return run
  }
}
