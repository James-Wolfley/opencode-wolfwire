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
  let requestHook
  const ctx = {
    location: { directory: process.cwd() },
    session: {
      synthetic: async () => {},
      async hook(name, callback, options) {
        assert.equal(name, "model.request")
        assert.deepEqual(options, { providerID: "wolfwire" })
        requestHook = callback
      },
    },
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
        if (provider?.info.name.includes("%")) events.emit("meter", provider.info.name)
      },
    },
    event: {
      async *subscribe({ signal }) {
        for await (const [event] of on(events, "credential", { signal })) yield event
      },
    },
  }
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.headers.Authorization, `Bearer ${key}`)
    assert.equal(options.redirect, "error")
    if (url.endsWith("/me/allowance")) {
      if (url.startsWith(BASE_URL)) return Response.json({ usage: {
        weekly: { percent: 42, status: "ok", resetsAt: "2099-01-01T00:00:00Z" },
      } })
      return new Response("unsupported", { status: 404 })
    }
    return Response.json({ data: [{ id: "example-chat" }, { id: "tts", mode: "speech" }] })
  })
  const dispose = await wolfwire.setup(ctx)
  t.after(dispose)
  assert.deepEqual(commands, ["wolfwire"])
  for (const sessionID of ["session-a", "session-a", "session-b"]) {
    const headers = { existing: "value" }
    requestHook({ sessionID, headers })
    assert.deepEqual(headers, { existing: "value", "x-wolfwire-session": sessionID })
  }
  const meters = on(events, "meter", { signal: AbortSignal.timeout(5_000) })
  t.after(() => meters.return())
  const reloads = on(events, "reloaded", { signal: AbortSignal.timeout(5_000) })
  t.after(() => reloads.return())
  assert.equal(provider, undefined)

  signedIn = true
  events.emit("credential", { type: "credential.updated" })
  const [first] = (await reloads.next()).value
  assert.equal(first.info.name, "Wolfwire  W ▮▮▮▮▯▯▯ 58% left")
  assert.equal(provider.info.id, "wolfwire")
  assert.deepEqual(tools, ["wolfwire_voices", "wolfwire_speech"])
  assert.equal(provider.info.integrationID, "wolfwire")
  assert.equal(provider.info.settings.baseURL, BASE_URL)
  assert.equal(provider.models[0].id, "example-chat")
  assert.deepEqual((await meters.next()).value, ["Wolfwire  W ▮▮▮▮▯▯▯ 58% left"])
  assert.ok(provider.models.every(model => !model.name.includes("%")))
  assert.deepEqual(provider.sourceConnection, connection)
  assert.ok(!JSON.stringify(provider).includes(key))

  endpoint = "https://gateway.example.com"
  events.emit("credential", { type: "credential.updated" })
  assert.deepEqual((await reloads.next()).value, [undefined])
  const [updated] = (await reloads.next()).value
  assert.equal(updated.info.settings.baseURL, `${endpoint}/v1`)
  assert.equal(updated.info.name, "Wolfwire")
  assert.equal(updated.models[0].id, "example-chat")
  assert.deepEqual(updated.sourceConnection, connection)

  signedIn = false
  events.emit("credential", { type: "credential.updated" })
  await reloads.next()
  assert.equal(provider, undefined)
  assert.deepEqual(tools, [])
  assert.deepEqual(fetch.mock.calls.map(({ arguments: [url] }) => url), [
    `${BASE_URL}/me/allowance`,
    `${BASE_URL}/models?include=voices`,
    `${endpoint}/v1/me/allowance`,
    `${endpoint}/v1/models?include=voices`,
  ])
})
