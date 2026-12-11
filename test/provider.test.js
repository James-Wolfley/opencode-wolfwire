import assert from "node:assert/strict"
import { EventEmitter, on } from "node:events"
import test from "node:test"
import wolfwire from "../index.js"

test("registers normal key login, publishes discovery under that account, and withdraws it on logout", async (t) => {
  const events = new EventEmitter()
  const connection = { type: "credential", id: "sample-account" }
  const key = "unit-test-placeholder"
  let signedIn = false
  let provider
  let render
  const ctx = {
    integration: {
      transform: async (configure) => configure({
        update(id, update) {
          assert.equal(id, "wolfwire")
          const integration = {}
          update(integration)
          assert.equal(integration.name, "Wolfwire")
        },
        method: {
          update({ integrationID, method }) {
            assert.equal(integrationID, "wolfwire")
            assert.deepEqual(method, { type: "key", label: "Wolfwire API key" })
          },
        },
      }),
      connection: {
        active: async () => signedIn ? connection : undefined,
        resolve: async () => ({ type: "key", key }),
      },
    },
    provider: {
      transform: async (callback) => { render = callback },
      async reload() {
        provider = undefined
        render({ add: (entry) => { provider = entry } })
        events.emit("reloaded")
      },
    },
    event: {
      async *subscribe({ signal }) {
        for await (const [event] of on(events, "credential", { signal })) yield event
      },
    },
  }
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ data: [{ id: "example-chat" }] }))
  const dispose = await wolfwire.setup(ctx)
  t.after(dispose)
  const reloads = on(events, "reloaded", { signal: AbortSignal.timeout(5_000) })
  t.after(() => reloads.return())
  assert.equal(provider, undefined)

  signedIn = true
  events.emit("credential", { type: "credential.updated" })
  await reloads.next()
  assert.equal(provider.info.id, "wolfwire")
  assert.equal(provider.info.integrationID, "wolfwire")
  assert.equal(provider.models[0].id, "example-chat")
  assert.deepEqual(provider.sourceConnection, connection)
  assert.ok(!JSON.stringify(provider).includes(key))

  signedIn = false
  events.emit("credential", { type: "credential.updated" })
  await reloads.next()
  assert.equal(provider, undefined)
  assert.equal(fetch.mock.callCount(), 1)
})
