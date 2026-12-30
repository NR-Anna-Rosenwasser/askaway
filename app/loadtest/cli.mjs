// Terminal version of the load test (Node 20+). Bundled into the downloadable
// script by script.ts, and used by scripts/loadtest.mjs.

import { writeFileSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { resolve as resolvePath } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { Readable } from 'node:stream'
import { LIMITS, runLoadTest } from './engine.mjs'
import { describe, reportName, toHtml } from './report.mjs'

const CLI_TEXT = {
  de: {
    node: 'Dieses Skript braucht Node.js 20 oder neuer: https://nodejs.org',
    clients: 'Wie viele Teilnehmende simulieren?', seconds: 'Wie viele Sekunden?',
    network: 'Empfang (real = nur echte Verbindung, weak = schwach, poor = sehr schlecht)',
    invalid: 'Ungültiger Wert für', stopHint: 'Mit Ctrl+C stoppst du den Test.', stopping: 'Wird gestoppt…',
    phases: { baseline: 'Verbindung messen', probe: 'Vorbereiten', join: 'Beitreten', activity: 'Fragen & Votes', burst: 'Alle voten gleichzeitig', reconnect: 'Alle verbinden sich neu', done: 'Fertig' },
    live: 'live', requests: 'Anfragen', errors: 'Fehler', saved: 'Bericht gespeichert:',
    destroy: 'Lasttest jetzt löschen? Link und Skript funktionieren danach nicht mehr. (j/N) ',
    destroyed: 'Gelöscht 🧹', destroyFailed: 'Löschen hat nicht geklappt. Du kannst es in den Einstellungen des Events tun.',
  },
  en: {
    node: 'This script needs Node.js 20 or newer: https://nodejs.org',
    clients: 'How many participants to simulate?', seconds: 'How many seconds?',
    network: 'Reception (real = real connection only, weak, poor)',
    invalid: 'Invalid value for', stopHint: 'Press Ctrl+C to stop the test.', stopping: 'Stopping…',
    phases: { baseline: 'Measuring connection', probe: 'Preparing', join: 'Joining', activity: 'Questions & votes', burst: 'Everyone votes at once', reconnect: 'Everyone reconnects', done: 'Done' },
    live: 'live', requests: 'requests', errors: 'errors', saved: 'Report saved:',
    destroy: 'Delete the load test now? The link and this script will stop working. (y/N) ',
    destroyed: 'Deleted 🧹', destroyFailed: 'Could not delete it. You can do that in the event settings.',
  },
}

// Node's own fetch may put every request to an HTTPS server on one shared HTTP/2
// connection (default since Node 26). That stalls with many live connections and
// isn't realistic either: at an event every phone brings its own connection.
// node:https speaks HTTP/1.1 and opens one connection per parallel request.
function separateConnections() {
  const agents = {
    'http:': new http.Agent({ keepAlive: true, maxFreeSockets: Infinity }),
    'https:': new https.Agent({ keepAlive: true, maxFreeSockets: Infinity }),
  }
  /** @param {string} url @param {any} init @returns {Promise<Response>} */
  const send = (url, init, retried = false) => new Promise((resolve, reject) => {
    const protocol = url.startsWith('https:') ? 'https:' : 'http:'
    const headers = { ...init.headers }
    if (init.body) headers['content-length'] = Buffer.byteLength(init.body)
    const request = (protocol === 'https:' ? https : http).request(url, {
      method: init.method || 'GET', headers, signal: init.signal, agent: agents[protocol],
    }, (message) => {
      const status = message.statusCode || 500
      const empty = status === 204 || status === 304
      if (empty) message.resume()
      resolve(new Response(empty ? null : /** @type {any} */ (Readable.toWeb(message)), { status }))
    })
    request.on('error', (err) => {
      // The server closed an idle connection just as we reused it: normal, try once more.
      const code = /** @type {NodeJS.ErrnoException} */ (err).code
      if (!retried && request.reusedSocket && code === 'ECONNRESET') send(url, init, true).then(resolve, reject)
      else reject(err)
    })
    request.end(init.body)
  })
  return /** @type {typeof fetch} */ (/** @type {unknown} */ (send))
}

/**
 * Flags: --clients 1000 --seconds 60 --network real|weak|poor --destroy --yes (no questions)
 * @param {{ baseUrl: string, code: string, key: string, lang?: string }} config
 * @returns {Promise<number>} exit status
 */
export async function runCli(config) {
  const t = config.lang === 'en' ? CLI_TEXT.en : CLI_TEXT.de
  if (Number(process.versions.node.split('.')[0]) < 20) {
    console.error(t.node)
    return 1
  }
  const argv = process.argv.slice(2)
  const flag = (/** @type {string} */ name) => {
    const index = argv.indexOf(`--${name}`)
    return index >= 0 ? argv[index + 1] : undefined
  }
  const interactive = !!process.stdin.isTTY && !argv.includes('--yes')

  /** @param {string} name @param {string} question @param {string} fallback */
  const option = async (name, question, fallback) => {
    const given = flag(name)
    if (given !== undefined || !interactive) return given ?? fallback
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    rl.on('SIGINT', () => process.exit(130))
    const answer = (await rl.question(`${question} [${fallback}] `)).trim()
    rl.close()
    return answer || fallback
  }
  /** @param {string} name @param {string} value @param {boolean} valid */
  const valid = (name, value, ok) => {
    if (!ok) console.error(`${t.invalid} --${name}: ${value}`)
    return ok
  }

  console.log(`Ask Away! 🧪 ${config.baseUrl} · ${config.code}\n`)
  const clientsText = await option('clients', t.clients, '1000')
  const clients = Number(clientsText)
  if (!valid('clients', clientsText, Number.isInteger(clients) && clients >= 1 && clients <= LIMITS.clients)) return 1
  const secondsText = await option('seconds', t.seconds, '60')
  const seconds = Number(secondsText)
  if (!valid('seconds', secondsText, Number.isInteger(seconds) && seconds >= 5 && seconds <= LIMITS.seconds)) return 1
  const network = await option('network', t.network, 'real')
  if (!valid('network', network, ['real', 'weak', 'poor'].includes(network))) return 1

  console.log(`\n${t.stopHint}`)
  const controller = new AbortController()
  const onInterrupt = () => {
    if (controller.signal.aborted) process.exit(130)
    console.log(`\n${t.stopping}`)
    controller.abort()
  }
  process.on('SIGINT', onInterrupt)

  let lastPhase = ''
  const result = await runLoadTest({
    ...config,
    clients,
    seconds,
    network: /** @type {import('./engine.mjs').NetworkProfile} */ (network),
    runner: { kind: 'node', name: `Node.js ${process.versions.node} (${process.platform})` },
    fetch: separateConnections(),
    signal: controller.signal,
    onProgress: (p) => {
      const phases = /** @type {Record<string, string>} */ (t.phases)
      const line = `${String(Math.round(p.progress * 100)).padStart(3)} %  ${phases[p.phase]} · ${p.live}/${p.joined} ${t.live} · ${p.requests} ${t.requests} · ${p.errors} ${t.errors}`
      if (process.stdout.isTTY) process.stdout.write(`\r\x1b[K${line}`)
      else if (p.phase !== lastPhase) console.log(line)
      lastPhase = p.phase
    },
  })
  process.off('SIGINT', onInterrupt)

  const summary = describe(result, config.lang || 'de')
  const icons = { good: '✅', borderline: '🟡', problem: '❌' }
  console.log(`\n\n${summary.headline}\n${summary.participants}\n`)
  for (const c of summary.checks) console.log(`${icons[c.level]} ${c.label}: ${c.value}  (${c.limit})`)
  for (const [name, count] of Object.entries(result.errors)) console.log(`   ${count}× ${name}`)
  console.log('')
  for (const note of summary.notes) console.log(`ℹ️  ${note}`)

  const name = resolvePath(reportName(result))
  writeFileSync(`${name}.html`, toHtml(result, config.lang || 'de'))
  writeFileSync(`${name}.json`, JSON.stringify(result, null, 2))
  console.log(`\n${t.saved}\n  ${name}.html\n  ${name}.json\n`)

  let destroy = argv.includes('--destroy')
  if (!destroy && interactive && result.status !== 'destroyed') {
    const rl = createInterface({ input: process.stdin, output: process.stdout })
    destroy = /^[jy]/i.test((await rl.question(t.destroy)).trim())
    rl.close()
  }
  if (destroy && result.status !== 'destroyed') {
    const res = await fetch(`${config.baseUrl}/api/askaway/events/${config.code}/load-test`, {
      method: 'DELETE', headers: { 'x-askaway-loadtest': config.key },
    }).catch(() => null)
    console.log(res?.ok ? t.destroyed : t.destroyFailed)
  }
  return result.status === 'failed' ? 1 : 0
}
