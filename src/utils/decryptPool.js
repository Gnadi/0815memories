import { decryptBlob } from './encryption'
import { devWarn } from './devLog'

/**
 * A small pool of workers that decrypt media off the main thread.
 *
 * A feed full of photos means megabytes of AES-GCM per screen. On the main
 * thread that lands as long tasks between frames, which is what scrolling
 * felt like. The bytes are transferred both ways, so nothing is copied.
 *
 * Every failure path falls back to decrypting on the main thread: no Worker
 * (the SSG pre-render runs in Node), construction throws, a job errors. The
 * fallback is the code that ran before this file existed, so the worst case is
 * today's behaviour.
 */

const MAX_WORKERS = 3

let workers = null
let nextWorker = 0
let nextJobId = 1
let keyedWith = null
// Set once the pool has proved it cannot be used on this browser, so the
// fallback is taken straight away instead of being rediscovered per photo.
let poolUnusable = false
// Pools that crashed. A worker script that cannot load (an old chunk after a
// deploy, say) crashes every pool built from it, and each crash costs the
// photos in flight a second download, so after a few the main thread it is.
let crashes = 0
const MAX_CRASHES = 3

/**
 * Stop every worker of a pool and settle every job it holds. terminate() fires
 * no event, so a job left in `pending` would never settle: its caller would
 * wait for good, and useDecryptedMedia's slot with it. After a few logouts in
 * one tab no photo decrypted any more.
 */
function stopPool(pool, reason) {
  for (const { worker, pending } of pool) {
    for (const job of pending.values()) job.reject(new Error(reason))
    pending.clear()
    worker.terminate()
  }
}

function createWorkers() {
  const count = Math.max(
    1,
    Math.min(MAX_WORKERS, (globalThis.navigator?.hardwareConcurrency ?? 4) - 1)
  )

  const pool = Array.from({ length: count }, () => {
    const worker = new Worker(new URL('./decryptWorker.js', import.meta.url), { type: 'module' })
    const pending = new Map()

    worker.onmessage = (event) => {
      const { id, plaintext, error } = event.data
      const job = pending.get(id)
      if (!job) return
      pending.delete(id)
      if (error) job.reject(new Error(error))
      else job.resolve(plaintext)
    }
    worker.onerror = () => {
      // The whole pool goes, not only this worker: the others would otherwise
      // live on, holding the key, after the pool that knew them was dropped.
      // The next call rebuilds it — or, if construction is broken on this
      // browser, quietly settles on the main-thread path.
      stopPool(pool, 'Worker crashed')
      if (workers === pool) {
        workers = null
        keyedWith = null
      }
      if (++crashes >= MAX_CRASHES) poolUnusable = true
    }

    return { worker, pending }
  })
  return pool
}

function ensureWorkers() {
  if (workers) return workers
  if (poolUnusable) return null
  if (typeof Worker === 'undefined') return null
  try {
    workers = createWorkers()
  } catch (err) {
    devWarn('Decrypt workers unavailable, falling back to the main thread:', err)
    workers = null
  }
  return workers
}

/**
 * Decrypt into a Blob. `encryptedBuffer` is consumed — it is transferred to the
 * worker and left detached — so callers must not reuse it afterwards.
 */
export async function decryptBlobOffThread(key, encryptedBuffer, mimeType) {
  const pool = ensureWorkers()
  if (!pool) return decryptBlob(key, encryptedBuffer, mimeType)

  // Hand the key over once per key, not once per job.
  if (keyedWith !== key) {
    try {
      for (const { worker } of pool) worker.postMessage({ type: 'key', key })
    } catch (err) {
      // A CryptoKey is structured-cloneable by spec, but the spec is not every
      // engine, and a DataCloneError here used to travel all the way up to
      // useDecryptedMedia as a failed photo — once per photo, forever, with the
      // main-thread path this module advertises never taken.
      //
      // This is also the last moment at which falling back is free: the buffer
      // has not been transferred yet, so it is still readable.
      devWarn('Decrypt workers cannot hold the key, falling back to the main thread:', err)
      terminateDecryptPool()
      poolUnusable = true
      return decryptBlob(key, encryptedBuffer, mimeType)
    }
    keyedWith = key
  }

  const entry = pool[nextWorker++ % pool.length]
  const id = nextJobId++

  try {
    const plaintext = await new Promise((resolve, reject) => {
      entry.pending.set(id, { resolve, reject })
      entry.worker.postMessage({ type: 'decrypt', id, buffer: encryptedBuffer }, [encryptedBuffer])
    })
    return new Blob([plaintext], { type: mimeType })
  } catch (err) {
    entry.pending.delete(id)
    // The buffer is detached now, so there is nothing left to retry with here;
    // useDecryptedMedia surfaces this the same way it always has.
    throw err
  }
}

/**
 * Tear the pool down — used on logout alongside the media cache reset. Jobs
 * still in a worker reject, as the queued ones do.
 */
export function terminateDecryptPool() {
  if (!workers) return
  const pool = workers
  workers = null
  keyedWith = null
  stopPool(pool, 'Decrypt cancelled')
}
