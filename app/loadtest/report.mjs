// Turns a load test result into a verdict and a self-contained HTML report.
//
// The texts live here instead of i18n/locales because the laptop script uses
// this file outside the app. Keep both languages in step (Swiss spelling, du).

/** @typedef {import('./engine.mjs').LoadTestResult} LoadTestResult */
/** @typedef {'good' | 'borderline' | 'problem'} Level */
/** @typedef {{ id: string, level: Level, label: string, value: string, limit: string }} Check */

const TEXT = {
  de: {
    title: 'Lasttest-Bericht',
    level: { good: 'Gut', borderline: 'Grenzwertig', problem: 'Problem' },
    overall: {
      good: 'Sieht gut aus! 🎉', borderline: 'Läuft, aber mit Luft nach oben 🤔', problem: 'Hier klemmt etwas 🥺',
      none: 'Zu wenig Daten für ein Urteil 🌱',
    },
    status: {
      stopped: 'Der Test wurde vorzeitig gestoppt. Die Zahlen sind unvollständig.',
      destroyed: 'Der Lasttest wurde während des Tests gelöscht. Die Zahlen sind unvollständig.',
      failed: 'Der Test konnte nicht zu Ende laufen.',
    },
    checks: {
      latency: 'Verbindung: Antwortzeit', jitter: 'Verbindung: Schwankung', download: 'Verbindung: Download',
      joined: 'Beigetreten', response: 'Votes: Antwortzeit (p95)', burst: 'Alle voten gleichzeitig (p95)',
      errors: 'Fehlgeschlagene Anfragen', delay: 'Votes auf anderen Handys (p95)', delivery: 'Angekommene Live-Updates',
      drops: 'Unerwartete Abbrüche', reconnect: 'Wieder verbunden nach Ausfall',
    },
    limit: 'gut bis {good}, Problem ab {bad}', limitMin: 'gut ab {good}, Problem unter {bad}',
    details: 'Details', area: 'Bereich', result: 'Ergebnis', limits: 'Grenzwerte', rating: 'Urteil',
    setup: 'Rahmenbedingungen', date: 'Datum', server: 'Server', device: 'Gerät', connection: 'Verbindung',
    clients: 'Simulierte Teilnehmende', duration: 'Dauer der Hauptphase', network: 'Empfang',
    networks: { real: 'nur echte Verbindung', weak: 'schwach (simuliert)', poor: 'sehr schlecht (simuliert)' },
    clientsText: '{joined} von {requested} beigetreten: {live} mit Live-Verbindung, {requestOnly} nur mit Anfragen',
    requests: 'Anfragen (ms)', type: 'Art', count: 'Anzahl', max: 'Max.', errorsTitle: 'Fehler', noErrors: 'Keine Fehler 🎉',
    notes: 'Gut zu wissen',
    capacity: 'Dieser Browser konnte höchstens {capacity} Live-Verbindungen gleichzeitig halten. Mit dem Skript auf dem Laptop sind viel mehr möglich.',
    simulated: 'Schlechter Empfang wurde simuliert: Verzögerungen sind in den Zeiten enthalten. Zusätzlich gingen {lostRequests} Anfragen und {drops} Verbindungen absichtlich verloren; sie zählen nicht als Fehler.',
    background: 'Die Seite war während des Tests im Hintergrund oder der Bildschirm war aus. Das bremst den Browser und kann die Zahlen verfälschen.',
    radio: 'Dieses Gerät hat nur eine einzige Funkverbindung. Der Test zeigt, was Server und Internetanschluss aushalten, aber nicht, wie das WLAN mit vielen einzelnen Handys zurechtkommt.',
    presence: 'Der Server hat {reported} verbundene Geräte gezählt, auf diesem Gerät waren es {expected}. Läuft der Test auf mehreren Geräten, ist die Zahl höher.',
    names: { 'page-load': 'Seite laden', join: 'Beitreten', subscribe: 'Live-Updates abonnieren', ask: 'Frage stellen', vote: 'Voten', unvote: 'Vote zurücknehmen', 'vote-burst': 'Alle voten gleichzeitig', presence: 'Teilnehmende zählen' },
  },
  en: {
    title: 'Load test report',
    level: { good: 'Good', borderline: 'Borderline', problem: 'Problem' },
    overall: {
      good: 'Looking good! 🎉', borderline: 'It works, with room for improvement 🤔', problem: 'Something is struggling 🥺',
      none: 'Not enough data for a verdict 🌱',
    },
    status: {
      stopped: 'The test was stopped early. The numbers are incomplete.',
      destroyed: 'The load test was deleted while it was running. The numbers are incomplete.',
      failed: 'The test could not finish.',
    },
    checks: {
      latency: 'Connection: response time', jitter: 'Connection: variation', download: 'Connection: download',
      joined: 'Joined', response: 'Votes: response time (p95)', burst: 'Everyone votes at once (p95)',
      errors: 'Failed requests', delay: 'Votes on other phones (p95)', delivery: 'Live updates received',
      drops: 'Unexpected disconnects', reconnect: 'Back online after an outage',
    },
    limit: 'good up to {good}, problem from {bad}', limitMin: 'good from {good}, problem below {bad}',
    details: 'Details', area: 'Area', result: 'Result', limits: 'Limits', rating: 'Verdict',
    setup: 'Setup', date: 'Date', server: 'Server', device: 'Device', connection: 'Connection',
    clients: 'Simulated participants', duration: 'Length of the main phase', network: 'Reception',
    networks: { real: 'real connection only', weak: 'weak (simulated)', poor: 'very poor (simulated)' },
    clientsText: '{joined} of {requested} joined: {live} with a live connection, {requestOnly} with requests only',
    requests: 'Requests (ms)', type: 'Type', count: 'Count', max: 'Max', errorsTitle: 'Errors', noErrors: 'No errors 🎉',
    notes: 'Good to know',
    capacity: 'This browser could hold at most {capacity} live connections at once. The laptop script can open far more.',
    simulated: 'Poor reception was simulated: the delays are included in the times. On top, {lostRequests} requests and {drops} connections were lost on purpose; they do not count as errors.',
    background: 'The page was in the background or the screen was off during the test. That slows the browser down and can distort the numbers.',
    radio: 'This device has a single radio connection. The test shows what the server and the internet connection can take, but not how the Wi-Fi copes with many separate phones.',
    presence: 'The server counted {reported} connected devices, this device had {expected}. The number is higher when several devices run the test.',
    names: { 'page-load': 'Load page', join: 'Join', subscribe: 'Subscribe to live updates', ask: 'Ask a question', vote: 'Vote', unvote: 'Take back a vote', 'vote-burst': 'Everyone votes at once', presence: 'Count participants' },
  },
}

/** @param {string} lang */
function texts(lang) {
  return lang === 'en' ? TEXT.en : TEXT.de
}
/** @param {string} text @param {Record<string, unknown>} values */
function fill(text, values) {
  return text.replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ''))
}

/**
 * Rates each area. Areas without data (e.g. after an early stop) are left out.
 * @param {LoadTestResult} result @param {string} lang @returns {Check[]}
 */
export function assess(result, lang) {
  const t = texts(lang)
  /** @type {Check[]} */
  const checks = []
  /** @param {keyof typeof TEXT.de.checks} id @param {number} value @param {number} good @param {number} bad @param {string} unit @param {boolean} [higherIsBetter] */
  const add = (id, value, good, bad, unit, higherIsBetter = false) => {
    /** @type {Level} */
    const level = higherIsBetter
      ? (value >= good ? 'good' : value >= bad ? 'borderline' : 'problem')
      : (value <= good ? 'good' : value < bad ? 'borderline' : 'problem')
    const digits = unit === '%' ? 1 : 0
    checks.push({
      id, level, label: t.checks[id],
      // Never round a failed check up to a perfect-looking 100 %.
      value: `${unit === '%' ? Math.floor(value * 10) / 10 : value.toFixed(unit === 'Mbit/s' ? 1 : digits)} ${unit}`.trim(),
      limit: fill(higherIsBetter ? t.limitMin : t.limit, { good: `${good} ${unit}`.trim(), bad: `${bad} ${unit}`.trim() }),
    })
  }
  const { baseline, participants, realtime, massReconnect } = result
  if (baseline.latency.count) {
    add('latency', baseline.latency.p50, 100, 300, 'ms')
    add('jitter', baseline.jitter, 30, 100, 'ms')
  }
  if (baseline.downloadMbps !== null) add('download', baseline.downloadMbps, 5, 1, 'Mbit/s', true)
  if (result.status !== 'stopped' && result.status !== 'destroyed' && baseline.latency.count) {
    add('joined', (participants.joined / participants.requested) * 100, 99.5, 97, '%', true)
  }
  if (result.api.vote?.count) add('response', result.api.vote.p95, 500, 2000, 'ms')
  if (result.api['vote-burst']?.count) add('burst', result.api['vote-burst'].p95, 2000, 5000, 'ms')
  if (result.requests) add('errors', (result.errorCount / result.requests) * 100, 0.5, 2, '%')
  if (realtime.expected) {
    add('delay', realtime.delay.p95, 1000, 3000, 'ms')
    add('delivery', (realtime.received / realtime.expected) * 100, 99.5, 97, '%', true)
  }
  if (participants.live) add('drops', (realtime.unexpectedDrops / participants.live) * 100, 1, 5, '%')
  if (massReconnect.clients) {
    const allBack = massReconnect.recovered === massReconnect.clients
    add('reconnect', massReconnect.time.p95, 3000, 10000, 'ms')
    const check = /** @type {Check} */ (checks[checks.length - 1])
    check.value = `${massReconnect.recovered}/${massReconnect.clients}, ${check.value} (p95)`
    if (!allBack) check.level = 'problem'
  }
  return checks
}

/** Overall verdict, summary line and notes. @param {LoadTestResult} result @param {string} lang */
export function describe(result, lang) {
  const t = texts(lang)
  const checks = assess(result, lang)
  /** @type {Level | null} */
  const level = result.status === 'failed' || checks.some(c => c.level === 'problem')
    ? 'problem'
    : checks.some(c => c.level === 'borderline') ? 'borderline' : checks.length ? 'good' : null
  const { participants } = result
  const notes = []
  if (result.status !== 'completed') notes.push(t.status[result.status] + (result.failure ? ` (${result.failure})` : ''))
  if (participants.capacity !== null && participants.requestOnly > 0) notes.push(fill(t.capacity, { capacity: participants.capacity }))
  if (result.options.network !== 'real') notes.push(fill(t.simulated, result.simulated))
  if (result.background) notes.push(t.background)
  if (result.presence.expected && result.presence.reported !== result.presence.expected) notes.push(fill(t.presence, result.presence))
  notes.push(t.radio)
  return {
    level,
    // An incomplete run must not look like a passed one.
    headline: result.status === 'completed' || level === 'problem' ? t.overall[level || 'none'] : t.overall.none,
    participants: fill(t.clientsText, participants),
    levels: t.level,
    checks,
    notes,
  }
}

/** @param {unknown} value */
function html(value) {
  return String(value).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
}

/** @param {LoadTestResult} result @param {string} lang */
export function toHtml(result, lang) {
  const t = texts(lang)
  const summary = describe(result, lang)
  /** @param {unknown[]} cells @param {string} [tag] */
  const row = (cells, tag = 'td') => `<tr>${cells.map(c => `<${tag}>${c}</${tag}>`).join('')}</tr>`
  const date = new Date(result.startedAt).toLocaleString(lang === 'en' ? 'en-GB' : 'de-CH')
  const setup = [
    [t.date, date], [t.server, result.baseUrl], [t.device, result.runner.name],
    ...(result.runner.connection ? [[t.connection, result.runner.connection]] : []),
    [t.clients, summary.participants], [t.duration, `${result.options.seconds} s`],
    [t.network, t.networks[result.options.network]],
  ]
  const names = /** @type {Record<string, string>} */ (t.names)
  const errors = Object.entries(result.errors).sort((a, b) => b[1] - a[1])
  return `<!DOCTYPE html>
<html lang="${lang === 'en' ? 'en' : 'de-CH'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${t.title} · Ask Away!</title>
<style>
body{font:16px/1.5 system-ui,sans-serif;color:#2a0099;background:#fff5fc;margin:0;padding:24px 16px}
main{max-width:820px;margin:auto}h1{margin:0;color:#4400ff}h2{margin:32px 0 8px;color:#4400ff}
.overall{font-size:1.4rem;font-weight:700;margin:4px 0 0}.box{overflow-x:auto;background:#fff;border-radius:16px;padding:8px 16px}
table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:8px 12px 8px 0;border-bottom:1px solid #eee3ff;vertical-align:top}
tr:last-child td{border:0}td{overflow-wrap:break-word;hyphens:auto}.setup td:last-child{overflow-wrap:anywhere}.num td:not(:first-child),.num th:not(:first-child){text-align:right;font-variant-numeric:tabular-nums}
.good,.borderline,.problem{font-weight:700;white-space:nowrap}.good{color:#0b6e4f}.borderline{color:#8a5a00}.problem{color:#b3123f}
@media print{body{background:#fff;padding:0}}
</style></head><body><main>
<h1>${t.title}</h1><p class="overall">${html(summary.headline)}</p>
<h2>${t.details}</h2><div class="box"><table>${row([t.area, t.result, t.rating, t.limits], 'th')}
${summary.checks.map(c => row([html(c.label), html(c.value), `<span class="${c.level}">${t.level[c.level]}</span>`, html(c.limit)])).join('\n')}</table></div>
<h2>${t.notes}</h2><ul>${summary.notes.map(n => `<li>${html(n)}</li>`).join('')}</ul>
<h2>${t.setup}</h2><div class="box"><table class="setup">${setup.map(([k, v]) => row([html(k), html(v)])).join('\n')}</table></div>
<h2>${t.requests}</h2><div class="box"><table class="num">${row([t.type, t.count, 'p50', 'p95', 'p99', t.max], 'th')}
${Object.entries(result.api).map(([name, s]) => row([html(names[name] || name), s.count, ...[s.p50, s.p95, s.p99, s.max].map(v => Math.round(v))])).join('\n')}</table></div>
<h2>${t.errorsTitle}</h2>${errors.length ? `<div class="box"><table>${errors.map(([k, n]) => row([`${n}×`, html(k)])).join('\n')}</table></div>` : `<p>${t.noErrors}</p>`}
</main></body></html>
`
}

/** File name without extension. @param {LoadTestResult} result */
export function reportName(result) {
  return `askaway-loadtest-${result.code}-${result.startedAt.slice(0, 19).replace(/[T:]/g, '-')}`
}
