import assert from "node:assert/strict"
import { EventEmitter, on } from "node:events"
import test from "node:test"
import wolfwire from "../index.js"
import { BASE_URL } from "../dist/catalog.js"

test("registers normal key login, updates discovery and transport together, and withdraws on logout", async (t) => {
  const events = new EventEmitter()
  const connection = { type: "credential", id: "sample-account" }
  const key = "unit-test-placeholder"
  let endpoint
  let signedIn = false
  let provider
  let render
  let tools
  let renderTools
  let commands
  let renderCommands
  const ctx = {
    location: { directory: process.cwd() },
    session: { synthetic: async () => {} },
    command: {
      transform: async callback => { renderCommands = callback },
      async reload() {
        commands = []
        renderCommands({ add: command => commands.push(command.name) })
      },
    },
    tool: {
      transform: async callback => { renderTools = callback },
      async reload() {
        tools = []
        renderTools({ add: tool => tools.push(tool.name) })
        events.emit("reloaded", provider)
      },
    },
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
            assert.equal(method.type, "key")
            assert.equal(method.label, "Wolfwire API key")
            assert.equal(method.form[0].key, "endpoint")
            assert.notEqual(method.form[0].required, true)
          },
        },
      }),
      connection: {
        active: async () => signedIn ? connection : undefined,
        resolve: async () => ({ type: "key", key, metadata: { endpoint } }),
      },
    },
    provider: {
      transform: async (callback) => { render = callback },
      async reload() {
        provider = undefined
        render({ add: (entry) => { provider = entry } })
      },
    },
    event: {
      async *subscribe({ signal }) {
        for await (const [event] of on(events, "credential", { signal })) yield event
      },
    },
  }
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json({ data: [{ id: "example-chat" }, { id: "tts", mode: "speech" }] }))
  const dispose = await wolfwire.setup(ctx)
  t.after(dispose)
  assert.deepEqual(commands, ["wolfwire"])
  const reloads = on(events, "reloaded", { signal: AbortSignal.timeout(5_000) })
  t.after(() => reloads.return())
  assert.equal(provider, undefined)

  signedIn = true
  events.emit("credential", { type: "credential.updated" })
  await reloads.next()
  assert.equal(provider.info.id, "wolfwire")
  assert.deepEqual(tools, ["wolfwire_voices", "wolfwire_speech"])
  assert.equal(provider.info.integrationID, "wolfwire")
  assert.equal(provider.info.settings.baseURL, BASE_URL)
  assert.equal(provider.models[0].id, "example-chat")
  assert.deepEqual(provider.sourceConnection, connection)
  assert.ok(!JSON.stringify(provider).includes(key))

  endpoint = "https://gateway.example.com"
  events.emit("credential", { type: "credential.updated" })
  assert.deepEqual((await reloads.next()).value, [undefined])
  const [updated] = (await reloads.next()).value
  assert.equal(updated.info.settings.baseURL, `${endpoint}/v1`)
  assert.equal(updated.models[0].id, "example-chat")
  assert.deepEqual(updated.sourceConnection, connection)

  signedIn = false
  events.emit("credential", { type: "credential.updated" })
  await reloads.next()
  assert.equal(provider, undefined)
  assert.deepEqual(tools, [])
  assert.deepEqual(fetch.mock.calls.map(({ arguments: [url] }) => url), [
    `${BASE_URL}/models?include=voices`,
    `${endpoint}/v1/models?include=voices`,
  ])
})
