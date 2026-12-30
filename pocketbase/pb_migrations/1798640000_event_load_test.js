/// <reference path="../pb_data/types.d.ts" />

// Load tests run in a separate, temporary event that points back to the event
// it was created from. Deleting the real event deletes its test event too.

migrate((app) => {
  const events = app.findCollectionByNameOrId("events")
  events.fields.add(new RelationField({
    name: "load_test_of", collectionId: events.id, maxSelect: 1, cascadeDelete: true,
  }))
  events.fields.add(new TextField({ name: "load_test_key_hash", hidden: true }))
  events.fields.add(new DateField({ name: "load_test_expires_at" }))
  events.addIndex("idx_events_load_test_of", false, "load_test_of", "load_test_of != ''")
  app.save(events)
}, (app) => {
  // Without these fields a test event would look like a normal one.
  for (const test of app.findRecordsByFilter("events", "load_test_of != ''", "", 0, 0)) app.delete(test)
  const events = app.findCollectionByNameOrId("events")
  events.removeIndex("idx_events_load_test_of")
  events.fields.removeByName("load_test_of")
  events.fields.removeByName("load_test_key_hash")
  events.fields.removeByName("load_test_expires_at")
  app.save(events)
})
