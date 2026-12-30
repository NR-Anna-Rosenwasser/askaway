// Load test engine: simulates an audience against a temporary test event.
//
// Plain JavaScript without dependencies on purpose. The same file runs in the
// browser (pages/e/[code]/loadtest.vue), in the downloadable laptop script
// (script.ts) and in scripts/loadtest.mjs. Only use what browsers and Node 20
// both have: fetch, streams, timers.

/**
 * @typedef {'real' | 'weak' | 'poor'} NetworkProfile
 * @typedef {{ count: number, p50: number, p95: number, p99: number, max: number }} Stats
 * @typedef {{ phase: string, joined: number, live: number, requests: number, errors: number, messages: number, progress: number }} Progress
 * @typedef {object} LoadTestOptions
 * @property {string} baseUrl
 * @property {string} code  Code of the test event
 * @property {string} key  Access code of the load test
 * @property {number} clients
 * @property {number} seconds  Length of the main phase
 * @property {NetworkProfile} [network]
 * @property {boolean} [limitedConnections]  true in browsers: find out how many live connections are possible
 * @property {{ kind: 'browser' | 'node', name: string, connection?: string }} runner
 * @property {typeof fetch} [fetch]  Replacement for the global fetch (see cli.mjs)
 * @property {AbortSignal} [signal]
 * @property {(progress: Progress) => void} [onProgress]
 * @typedef {Awaited<ReturnType<typeof runLoadTest>>} LoadTestResult
 */

export const LIMITS = { clients: 5000, seconds: 900 }

const REQUEST_TIMEOUT = 15000
const DELIVERY_WINDOW = 10000
const MAX_BROWSER_STREAMS = 256
// Live updates are timed on a sample of the audience; everyone else only counts
// messages. Timing all of them would mostly measure this device's CPU.
const MAX_OBSERVERS = 50

// Added on top of the real connection. `drop` = average seconds until a live
// connection is lost.
const PROFILES = {
  real: null,
  weak: { delay: [150, 500], loss: 0.02, drop: 60 },
  poor: { delay: [500, 2000], loss: 0.1, drop: 20 },
}

/** @param {number[]} values @param {number} p */
function percentile(values, p) {
  if (!values.length) return 0
  return values[Math.min(values.length - 1, Math.floor((p / 100) * values.length))] || 0
}

/** @param {number[]} values @returns {Stats} */
function summarize(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const round = (/** @type {number} */ n) => Math.round(n * 10) / 10
  return {
    count: sorted.length,
    p50: round(percentile(sorted, 50)),
    p95: round(percentile(sorted, 95)),
    p99: round(percentile(sorted, 99)),
    max: round(sorted[sorted.length - 1] || 0),
  }
}

class Stopped extends Error {}

/** @param {LoadTestOptions} options */
export async function runLoadTest(options) {
  const base = options.baseUrl.replace(/\/$/, '')
  const eventPath = `/api/askaway/events/${options.code}`
  const clientCount = Math.max(1, Math.min(LIMITS.clients, Math.round(options.clients) || 1))
  const seconds = Math.max(5, Math.min(LIMITS.seconds, Math.round(options.seconds) || 60))
  const network = options.network || 'real'
  const profile = PROFILES[network]
  const startedAt = new Date()
  const send = options.fetch || ((/** @type {string} */ url, /** @type {RequestInit} */ init) => fetch(url, init))

  /** @type {Record<string, number[]>} */
  const latencies = {}
  /** @type {Record<string, number>} */
  const errors = {}
  const counters = { requests: 0, errors: 0, messages: 0, simulatedLost: 0, simulatedDrops: 0, unexpectedDrops: 0 }
  /** @type {number[]} */
  const reconnects = []
  /** @type {any[]} */
  const clients = []
  /** @type {Set<string>} */
  const questionIds = new Set()
  // Every vote update this device caused, and when observers received updates.
  /** @type {Array<{ key: string, start: number }>} */
  const sentUpdates = []
  /** @type {Array<Map<string, number[]>>} */
  const arrivals = []

  // --- stopping -------------------------------------------------------------------
  const controller = new AbortController()
  /** @type {'completed' | 'stopped' | 'destroyed' | 'failed'} */
  let status = 'completed'
  let failure = ''
  /** @param {'stopped' | 'destroyed' | 'failed'} reason */
  function stop(reason, detail = '') {
    if (controller.signal.aborted) return
    status = reason
    failure = detail
    controller.abort()
  }
  const onAbort = () => stop('stopped')
  if (options.signal?.aborted) onAbort()
  options.signal?.addEventListener('abort', onAbort)

  function checkRunning() {
    if (controller.signal.aborted) throw new Stopped()
  }
  /** Calls `fn` when the run stops; returns a function that unregisters it. @param {() => void} fn */
  function onStop(fn) {
    controller.signal.addEventListener('abort', fn, { once: true })
    return () => controller.signal.removeEventListener('abort', fn)
  }
  /** @param {number} ms @returns {Promise<void>} */
  function sleep(ms) {
    return new Promise((resolve, reject) => {
      if (controller.signal.aborted) return reject(new Stopped())
      const timer = setTimeout(() => {
        off()
        resolve()
      }, ms)
      const off = onStop(() => {
        clearTimeout(timer)
        reject(new Stopped())
      })
    })
  }

  // --- progress ---------------------------------------------------------------------
  let phase = 'baseline'
  let progress = 0
  let activityStart = 0
  const liveCount = () => clients.reduce((n, c) => n + (c.connected ? 1 : 0), 0)
  function report() {
    if (phase === 'activity') progress = 0.25 + 0.6 * Math.min(1, (performance.now() - activityStart) / (seconds * 1000))
    options.onProgress?.({
      phase, joined: clients.length, live: liveCount(),
      requests: counters.requests, errors: counters.errors, messages: counters.messages, progress,
    })
  }
  /** @param {string} name @param {number} value */
  function setPhase(name, value) {
    phase = name
    progress = value
    report()
  }
  const reporter = setInterval(report, 500)

  // --- requests -----------------------------------------------------------------------
  // Browsers only allow a few requests besides the live connections. Waiting
  // here (instead of inside the browser) keeps that wait out of the latencies.
  let slots = Infinity
  let inFlight = 0
  /** @type {Array<() => void>} */
  const queue = []
  async function acquire() {
    if (inFlight >= slots) await new Promise(resolve => queue.push(() => resolve(undefined)))
    else inFlight++
  }
  function release() {
    const next = queue.shift()
    if (next) next()
    else inFlight--
  }

  /** @param {string} name @param {string} detail */
  function countError(name, detail) {
    const key = `${name}: ${detail}`
    errors[key] = (errors[key] || 0) + 1
    counters.errors++
  }
  function networkDelay() {
    if (!profile) return 0
    const [min = 0, max = 0] = profile.delay
    return min + Math.random() * (max - min)
  }

  /**
   * @param {string} name @param {string} method @param {string} path
   * @param {{ body?: unknown, token?: string, reliable?: boolean }} [extra] reliable: never lost by the simulated network
   * @returns {Promise<{ data: any, start: number } | null>}
   */
  async function api(name, method, path, extra = {}) {
    checkRunning()
    const delay = networkDelay()
    if (delay) await sleep(delay)
    if (profile && !extra.reliable && Math.random() < profile.loss) {
      counters.simulatedLost++
      return null
    }
    await acquire()
    const abort = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      abort.abort()
    }, REQUEST_TIMEOUT)
    const off = onStop(() => abort.abort())
    try {
      checkRunning()
      counters.requests++
      /** @type {Record<string, string>} */
      const headers = { 'x-askaway-loadtest': options.key }
      if (extra.token) headers['x-askaway-participant'] = extra.token
      if (extra.body !== undefined) headers['content-type'] = 'application/json'
      const start = performance.now()
      const res = await send(base + path, {
        method, headers, signal: abort.signal, cache: 'no-store',
        body: extra.body === undefined ? undefined : JSON.stringify(extra.body),
      })
      const text = await res.text()
      ;(latencies[name] ||= []).push(performance.now() - start + delay)
      let data = null
      try {
        data = text ? JSON.parse(text) : {}
      } catch {
        // e.g. an HTML error page from the proxy
      }
      if (res.ok && data) return { data, start }
      const errorCode = data?.code ? String(data.code) : ''
      if (errorCode === 'event_not_found') stop('destroyed')
      else if (errorCode === 'load_test_invalid') stop('failed', errorCode)
      else countError(name, `${res.status} ${errorCode}`.trim())
      return null
    } catch (err) {
      checkRunning()
      const e = /** @type {any} */ (err)
      countError(name, timedOut ? 'timeout' : String(e?.cause?.code || e?.message || e))
      return null
    } finally {
      clearTimeout(timer)
      off()
      release()
    }
  }

  // --- live connections (Server-Sent Events) ----------------------------------------------
  /**
   * Opens one live connection. Resolves once the server has greeted it.
   * @param {number} timeout @param {(data: string) => void} onMessage @param {() => void} onDrop
   * @returns {Promise<{ id: string, close: () => void }>}
   */
  function openStream(timeout, onMessage, onDrop) {
    checkRunning()
    return new Promise((resolve, reject) => {
      const abort = new AbortController()
      let open = false
      let closed = false
      const close = () => {
        closed = true
        clearTimeout(timer)
        off()
        abort.abort()
      }
      const off = onStop(() => {
        close()
        reject(new Stopped())
      })
      const timer = setTimeout(() => {
        close()
        reject(new Error('timeout'))
      }, timeout)

      const read = async () => {
        const res = await send(base + '/api/realtime', {
          signal: abort.signal, cache: 'no-store', headers: { accept: 'text/event-stream' },
        })
        if (!res.ok || !res.body) throw new Error(String(res.status))
        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        for (;;) {
          const { value, done } = await reader.read()
          if (done) throw new Error('closed')
          buffer += decoder.decode(value, { stream: true })
          let index
          while ((index = buffer.indexOf('\n\n')) >= 0) {
            const chunk = buffer.slice(0, index)
            buffer = buffer.slice(index + 2)
            const event = /^event:(.*)$/m.exec(chunk)?.[1]?.trim()
            const data = /^data:(.*)$/m.exec(chunk)?.[1]
            if (!event || !data) continue
            if (event === 'PB_CONNECT') {
              open = true
              clearTimeout(timer)
              resolve({ id: JSON.parse(data).clientId, close })
            } else {
              onMessage(data)
            }
          }
        }
      }
      read().catch((err) => {
        if (closed) return
        close()
        if (open) onDrop()
        else reject(err)
      })
    })
  }

  /** @param {any} client @param {string} data */
  function onMessage(client, data) {
    counters.messages++
    if (data.startsWith('{"type":"deleted"')) return stop('destroyed')
    if (client.observer < 0) return
    const message = JSON.parse(data)
    if (message.type === 'question') questionIds.add(message.question.id)
    if (message.type === 'votes') {
      const key = `${message.id}:${message.votes}`
      const map = /** @type {Map<string, number[]>} */ (arrivals[client.observer])
      const list = map.get(key)
      const at = performance.now() + networkDelay()
      if (list) list.push(at)
      else map.set(key, [at])
    }
  }

  /** @param {any} client */
  async function goLive(client) {
    try {
      const delay = networkDelay()
      if (delay) await sleep(delay)
      const stream = await openStream(REQUEST_TIMEOUT, data => onMessage(client, data), () => {
        disconnect(client)
        counters.unexpectedDrops++
        reconnect(client).catch(() => {})
      })
      const subscribed = await api('subscribe', 'POST', '/api/realtime', {
        reliable: true,
        body: { clientId: stream.id, subscriptions: [`askaway/${options.code}`, `askaway/${options.code}/here`] },
      })
      if (!subscribed) {
        stream.close()
        return false
      }
      client.close = stream.close
      client.connected = true
      client.periods.push([performance.now(), Infinity])
      return true
    } catch (err) {
      if (err instanceof Stopped) throw err
      const e = /** @type {any} */ (err)
      countError('connect', String(e?.cause?.code || e?.message || e))
      return false
    }
  }
  /** @param {any} client */
  function disconnect(client) {
    client.close?.()
    client.close = null
    client.connected = false
    const last = client.periods[client.periods.length - 1]
    if (last && last[1] === Infinity) last[1] = performance.now()
  }
  // Same as the app: open the live connection again, then reload the event.
  /** @param {any} client */
  async function reconnect(client) {
    const start = performance.now()
    for (let attempt = 0; attempt < 5; attempt++) {
      if (await goLive(client)) {
        await api('page-load', 'GET', eventPath, { token: client.token })
        reconnects.push(performance.now() - start)
        return true
      }
      await sleep(500 * 2 ** attempt)
    }
    return false
  }

  // --- phases --------------------------------------------------------------------------------
  /** @type {{ latency: Stats, jitter: number, failed: number, downloadMbps: number | null }} */
  const baseline = { latency: summarize([]), jitter: 0, failed: 0, downloadMbps: null }
  async function measureBaseline() {
    const count = 20
    for (let i = 0; i < count; i++) if (!await api('baseline', 'GET', '/api/askaway/config')) baseline.failed++
    // The first request includes DNS and the TLS handshake.
    const values = (latencies.baseline || []).slice(1)
    delete latencies.baseline
    baseline.latency = summarize(values)
    const changes = values.slice(1).map((v, i) => Math.abs(v - /** @type {number} */ (values[i])))
    baseline.jitter = Math.round((changes.reduce((a, b) => a + b, 0) / (changes.length || 1)) * 10) / 10

    const speed = await api('speed', 'GET', `${eventPath}/load-test/speed`, { reliable: true })
    const ms = latencies.speed?.[0]
    delete latencies.speed
    if (speed && ms) baseline.downloadMbps = Math.round((speed.data.data.length * 8) / ms / 100) / 10
  }

  /** @type {number | null} */
  let capacity = null
  // Finds out how many live connections this browser can hold at once.
  async function probeConnections() {
    const wanted = Math.min(clientCount + 20, MAX_BROWSER_STREAMS)
    const timeout = Math.max(3000, baseline.latency.p95 * 10)
    /** @type {Array<{ close: () => void }>} */
    const streams = []
    let full = false
    while (!full && streams.length < wanted) {
      const batch = Array.from({ length: Math.min(streams.length < 8 ? 8 : 32, wanted - streams.length) }, () =>
        openStream(timeout, () => {}, () => {}).then(s => streams.push(s), (err) => {
          if (err instanceof Stopped) throw err
          full = true
        }))
      await Promise.all(batch)
    }
    capacity = streams.length
    streams.forEach(s => s.close())
    // Keep room for normal requests next to the live connections.
    slots = capacity <= 8 ? 2 : Math.max(6, Math.min(20, Math.round(capacity * 0.15)))
    await sleep(300)
    return Math.max(0, Math.min(clientCount, capacity - slots))
  }

  /** @param {number} liveTarget */
  async function joinAll(liveTarget) {
    const rampMs = Math.max(2000, Math.min(30000, clientCount * 10))
    const joins = []
    for (let i = 0; i < clientCount; i++) {
      const wantsLive = i < liveTarget
      joins.push((async () => {
        await api('page-load', 'GET', eventPath)
        const joined = await api('join', 'POST', `${eventPath}/participants`, { body: {}, reliable: true })
        if (!joined) return
        /** @type {any} */
        const client = {
          token: joined.data.token, voted: new Set(), connected: false, close: null, periods: [], wantsLive,
          observer: wantsLive && arrivals.length < MAX_OBSERVERS ? arrivals.push(new Map()) - 1 : -1,
        }
        clients.push(client)
        if (wantsLive && !await goLive(client)) await reconnect(client)
      })())
      await sleep(rampMs / clientCount)
    }
    await Promise.all(joins)
  }

  /** @param {any} client @param {string} name */
  async function vote(client, name) {
    const ids = [...questionIds]
    const open = ids.filter(id => !client.voted.has(id))
    // Now and then people take a vote back.
    const undo = client.voted.size > 0 && (!open.length || (name === 'vote' && Math.random() < 0.1))
    const pool = undo ? [...client.voted] : open
    const id = pool[Math.floor(Math.random() * pool.length)]
    if (!id) return
    if (undo) client.voted.delete(id)
    else client.voted.add(id)
    const result = await api(undo && name === 'vote' ? 'unvote' : name, undo ? 'DELETE' : 'POST',
      `${eventPath}/questions/${id}/vote`, { token: client.token, ...(undo ? {} : { body: {} }) })
    if (result) sentUpdates.push({ key: `${id}:${result.data.votes}`, start: result.start })
  }

  async function activity() {
    activityStart = performance.now()
    const endAt = activityStart + seconds * 1000
    const running = () => performance.now() < endAt
    // At most one question per person, so the question cooldown doesn't interfere.
    const questions = Math.min(clients.length, 40, Math.max(3, Math.round(seconds / 2)))

    const ask = async () => {
      for (let i = 0; i < questions && running(); i++) {
        const asked = await api('ask', 'POST', `${eventPath}/questions`, {
          token: clients[clients.length - 1 - i].token, body: { content: `Load test question #${i + 1} 🧪` },
        })
        if (asked) {
          questionIds.add(asked.data.question.id)
          clients[clients.length - 1 - i].voted.add(asked.data.question.id)
        }
        await sleep((seconds * 1000) / questions)
      }
    }
    // About one vote every 12 seconds per person.
    const votesEach = Math.max(2, Math.round(seconds / 12))
    const voteLoop = async (/** @type {any} */ client) => {
      for (let v = 0; v < votesEach; v++) {
        await sleep((Math.random() * seconds * 1000) / votesEach)
        if (!running()) break
        await vote(client, 'vote')
      }
    }
    // The projector and the moderation page poll this.
    const poll = async () => {
      while (running()) {
        await api('presence', 'GET', `${eventPath}/presence`)
        await sleep(5000)
      }
    }
    const dropConnections = async () => {
      if (!profile) return
      while (running()) {
        await sleep(1000)
        for (const client of clients) {
          if (!client.connected || Math.random() >= 1 / profile.drop) continue
          disconnect(client)
          counters.simulatedDrops++
          reconnect(client).catch(() => {})
        }
      }
    }
    await Promise.all([ask(), poll(), dropConnections(), ...clients.map(voteLoop)])
  }

  const presence = { expected: 0, reported: 0 }
  // When everyone was disconnected on purpose.
  let massReconnectAt = Infinity
  const massReconnect = { clients: 0, recovered: 0, time: summarize([]) }

  try {
    setPhase('baseline', 0)
    if (!await api('check', 'GET', `${eventPath}/load-test`, { reliable: true })) {
      checkRunning()
      stop('failed', Object.keys(errors)[0] || 'offline')
      checkRunning()
    }
    delete latencies.check
    await measureBaseline()

    setPhase('probe', 0.05)
    const liveTarget = options.limitedConnections ? await probeConnections() : clientCount

    setPhase('join', 0.1)
    await joinAll(liveTarget)
    if (!clients.length) {
      stop('failed', Object.keys(errors)[0] || 'offline')
      checkRunning()
    }
    const counted = await api('presence', 'GET', `${eventPath}/presence`, { reliable: true })
    presence.expected = liveCount()
    presence.reported = counted?.data.count || 0

    setPhase('activity', 0.25)
    await activity()

    // Everyone votes within the same second, e.g. right after a good question.
    setPhase('burst', 0.85)
    await Promise.all(clients.map(async (client) => {
      await sleep(Math.random() * 1000)
      await vote(client, 'vote-burst')
    }))
    await sleep(3000)

    // The Wi-Fi hiccups: everyone loses the connection and comes back at once.
    setPhase('reconnect', 0.92)
    const live = clients.filter(c => c.connected)
    const before = reconnects.length
    massReconnectAt = performance.now()
    live.forEach(disconnect)
    const back = await Promise.all(live.map(reconnect))
    massReconnect.clients = live.length
    massReconnect.recovered = back.filter(Boolean).length
    massReconnect.time = summarize(reconnects.slice(before))
    setPhase('done', 1)
  } catch (err) {
    if (!(err instanceof Stopped)) {
      status = 'failed'
      failure = String(err)
      controller.abort()
    }
  } finally {
    clearInterval(reporter)
  }

  // --- evaluation ------------------------------------------------------------------------------
  const endedAt = performance.now()
  const joined = clients.length
  const liveJoined = clients.filter(c => c.periods.length).length
  clients.forEach(disconnect)
  // Lets every remaining request and wait of this run end.
  controller.abort()
  options.signal?.removeEventListener('abort', onAbort)

  /** @type {number[]} */
  const delays = []
  let expected = 0
  for (const client of clients) {
    if (client.observer < 0) continue
    const map = /** @type {Map<string, number[]>} */ (arrivals[client.observer])
    for (const update of sentUpdates) {
      // Only count updates for people who were connected all the way through.
      const until = Math.min(update.start + DELIVERY_WINDOW, update.start < massReconnectAt ? massReconnectAt : endedAt, endedAt)
      if (until - update.start < 2000) continue
      if (!client.periods.some((/** @type {number[]} */ p) => /** @type {number} */ (p[0]) <= update.start && /** @type {number} */ (p[1]) >= until)) continue
      expected++
      const at = map.get(update.key)?.find(t => t >= update.start && t <= update.start + DELIVERY_WINDOW)
      if (at !== undefined) delays.push(at - update.start)
    }
  }

  return {
    version: 1,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    status: /** @type {'completed' | 'stopped' | 'destroyed' | 'failed'} */ (status),
    failure,
    code: options.code,
    baseUrl: base,
    runner: options.runner,
    options: { clients: clientCount, seconds, network },
    participants: { requested: clientCount, joined, live: liveJoined, requestOnly: joined - liveJoined, capacity },
    baseline,
    api: Object.fromEntries(Object.entries(latencies).map(([name, values]) => [name, summarize(values)])),
    requests: counters.requests,
    errorCount: counters.errors,
    errors,
    realtime: {
      messages: counters.messages, observers: arrivals.length, expected, received: delays.length,
      delay: summarize(delays), unexpectedDrops: counters.unexpectedDrops,
    },
    presence,
    massReconnect,
    simulated: { lostRequests: counters.simulatedLost, drops: counters.simulatedDrops },
    /** Set by the browser page if it went to the background during the test. */
    background: false,
  }
}
