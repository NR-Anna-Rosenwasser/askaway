/// <reference path="../../pb_data/types.d.ts" />

// Load tests: an owner creates a temporary test event plus a secret access code
// (header X-Askaway-Loadtest). The phone page and the downloadable script use
// that code to join as simulated participants. The real event is never touched.

const h = require(`${__hooks}/lib/http.js`)
const config = require(`${__hooks}/lib/config.js`)
const realtime = require(`${__hooks}/lib/realtime.js`)

const LIFETIME_HOURS = 24
// All runs of one load test together, so a leaked code can't fill the disk.
const MAX_PARTICIPANTS = 20000
const SPEED_TEST_BYTES = 1000000

function isTest(event) {
  return !!event.getString("load_test_of")
}

function isExpired(event) {
  return new Date(h.iso(event, "load_test_expires_at")).getTime() <= Date.now()
}

// An access code alone wouldn't protect a public instance (anyone can create an
// event), so only the instance's admin may create one. Dev servers are exempt.
function isAllowed(e) {
  if ($app.isDev()) return true
  if (e.hasSuperuserAuth()) return true
  const adminEmail = config.env("ADMIN_EMAIL", "").toLowerCase()
  return !!adminEmail && !!e.auth && e.auth.collection().name === "users" &&
    e.auth.verified() && e.auth.email().toLowerCase() === adminEmail
}

function requireCode(e, event) {
  const secret = h.header(e, "x_askaway_loadtest")
  if (!isTest(event) || !secret || isExpired(event) ||
    !$security.equal(h.hash(secret), event.getString("load_test_key_hash"))) {
    h.fail(403, "load_test_invalid")
  }
}

function findTest(event) {
  const found = $app.findRecordsByFilter("events", "load_test_of = {:id}", "-created", 1, 0, { id: event.id })
  return found.length ? found[0] : null
}

// Deletes the test event with all its data and stops every running device.
function remove(test) {
  const code = test.getString("code")
  $app.delete(test)
  realtime.broadcast(code, { type: "deleted" }, { type: "deleted" })
}

function ownedEvent(e) {
  const event = h.findEvent(e.request.pathValue("code"))
  h.requireAccess(e, event, "owner")
  return event
}

function testEvent(e) {
  const event = h.findEvent(e.request.pathValue("code"))
  requireCode(e, event)
  return event
}

// GET /api/askaway/events/{code}/admin/load-test
function status(e) {
  const event = ownedEvent(e)
  const test = findTest(event)
  return {
    allowed: !isTest(event) && isAllowed(e),
    test: test && !isExpired(test)
      ? {
          code: test.getString("code"),
          expiresAt: h.iso(test, "load_test_expires_at"),
          presence: realtime.presence(test.getString("code")),
        }
      : null,
  }
}

// POST /api/askaway/events/{code}/admin/load-test  (replaces an existing one)
function create(e) {
  const event = ownedEvent(e)
  if (isTest(event) || !isAllowed(e)) h.fail(403, "load_test_not_allowed")
  h.limit("load-test-create", event.id, 20, 3600)

  const previous = findTest(event)
  if (previous) remove(previous)

  let code = h.randomCode()
  for (let i = 0; i < 10 && $app.countRecords("events", $dbx.hashExp({ code })) > 0; i++) {
    code = h.randomCode()
  }
  const key = h.newSecret()
  const test = new Record($app.findCollectionByNameOrId("events"))
  test.set("code", code)
  test.set("title", "🧪 " + event.getString("title").slice(0, 110))
  // Nobody gets an owner or moderator key for the test event.
  test.set("owner_key_hash", h.hash(h.newSecret()))
  test.set("mod_key_hash", h.hash(h.newSecret()))
  test.set("screen", "questions")
  test.set("moderation", false)
  test.set("last_activity_at", h.now())
  test.set("load_test_of", event.id)
  test.set("load_test_key_hash", h.hash(key))
  test.set("load_test_expires_at", new Date(Date.now() + LIFETIME_HOURS * 3600000).toISOString())
  $app.save(test)

  return { code, key, expiresAt: h.iso(test, "load_test_expires_at") }
}

// DELETE /api/askaway/events/{code}/admin/load-test
function destroyByOwner(e) {
  const test = findTest(ownedEvent(e))
  if (test) remove(test)
}

// GET /api/askaway/events/{code}/load-test  ({code} = the test event)
function show(e) {
  const event = testEvent(e)
  return { title: event.getString("title"), expiresAt: h.iso(event, "load_test_expires_at") }
}

// DELETE /api/askaway/events/{code}/load-test
function destroy(e) {
  remove(testEvent(e))
}

// GET /api/askaway/events/{code}/load-test/speed: random text for the download test
function speed(e) {
  const event = testEvent(e)
  h.limit("load-test-speed", event.id, 60, 60)
  // no-transform: compression by a proxy would falsify the measurement.
  e.response.header().set("Cache-Control", "no-store, no-transform")
  return { data: $security.pseudorandomString(SPEED_TEST_BYTES) }
}

// Extra checks when joining a test event. It has its own rate limit, so a test
// can't use up the per-IP limit of real guests on the same Wi-Fi.
function requireJoin(e, event) {
  requireCode(e, event)
  h.limit("load-test-join", event.id, 10000, 60)
  if ($app.countRecords("participants", $dbx.hashExp({ event: event.id })) >= MAX_PARTICIPANTS) {
    h.fail(409, "load_test_full")
  }
}

function deleteExpired() {
  const now = new Date().toISOString().replace("T", " ")
  const expired = $app.findRecordsByFilter(
    "events", "load_test_of != '' && load_test_expires_at < {:now}", "", 1000, 0, { now }
  )
  for (const test of expired) remove(test)
  if (expired.length) console.log("[load test] deleted " + expired.length + " expired test(s)")
}

module.exports = { isTest, status, create, destroyByOwner, show, destroy, speed, requireJoin, deleteExpired }
