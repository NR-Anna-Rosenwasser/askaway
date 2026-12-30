/// <reference path="../pb_data/types.d.ts" />

// Lets moderators close the question form while the event keeps running.
// Stored as "closed" so that existing events (false) keep accepting questions.

migrate((app) => {
  const events = app.findCollectionByNameOrId("events")
  events.fields.add(new BoolField({ name: "questions_closed" }))
  app.save(events)
}, (app) => {
  const events = app.findCollectionByNameOrId("events")
  events.fields.removeByName("questions_closed")
  app.save(events)
})
