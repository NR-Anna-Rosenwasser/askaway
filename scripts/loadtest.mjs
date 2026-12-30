#!/usr/bin/env node
// Load test from the repository, using the same engine as the app
// (app/loadtest). Reports are written to the current folder.
//
//   node scripts/loadtest.mjs --clients 1000 --seconds 60
//     Local `npm run dev:pb` server: creates its own event and deletes it afterwards.
//
//   node scripts/loadtest.mjs --url https://ask.example.ch --code K7F2Q9 --key …
//     Any other server: create a load test under Settings on the moderation
//     page and take code and key from its link (/e/<code>/loadtest#key=<key>).
//
// More flags: --network real|weak|poor, --lang de|en, --destroy, --yes

import { runCli } from '../app/loadtest/cli.mjs'

const argv = process.argv.slice(2)
const arg = (name) => {
  const index = argv.indexOf(`--${name}`)
  return index >= 0 ? argv[index + 1] : undefined
}
const baseUrl = (arg('url') || 'http://127.0.0.1:8090').replace(/\/$/, '')
let code = arg('code')
let key = arg('key')

async function post(path, headers, body = {}) {
  const res = await fetch(`${baseUrl}/api/askaway${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (res.ok) return data
  if (data.code === 'load_test_not_allowed') {
    throw new Error('This server only accepts load tests created by its admin. Create one in the event settings and pass --code and --key.')
  }
  throw new Error(`${path}: ${res.status} ${data.code || ''}`)
}

async function remove(path, headers) {
  await fetch(`${baseUrl}/api/askaway${path}`, { method: 'DELETE', headers }).catch(() => {})
}

let cleanUp = async () => {}
if (!code || !key) {
  const event = await post('/events', {}, { title: 'Load test 🧪' })
  const owner = { 'x-askaway-key': event.ownerKey }
  // Deleting the event also deletes the load test that belongs to it.
  cleanUp = () => remove(`/events/${event.code}/admin`, owner)
  try {
    ;({ code, key } = await post(`/events/${event.code}/admin/load-test`, owner))
  } catch (err) {
    await cleanUp()
    console.error(err.message)
    process.exit(1)
  }
}

const status = await runCli({ baseUrl, code, key, lang: arg('lang') || 'en' })
await cleanUp()
process.exit(status)
