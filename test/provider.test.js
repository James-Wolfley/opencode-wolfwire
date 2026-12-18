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
  let allowance
  const hooks = {}
  const sessions = new Map([
    ["root", { id: "root" }],
    ["child-a", { id: "child-a", parentID: "root" }],
    ["child-b", { id: "child-b", parentID: "root", fork: { sessionID: "other" } }],
    ["fork", { id: "fork", fork: { sessionID: "child-a" } }],
    ["mismatch", { id: "other" }],
    ["broken-fork", { id: "broken-fork", fork: {} }],
    ["invalid", { id: "invalid", parentID: "a,b" }],
  ])
  const ctx = {
    rpc: { async register(def, handlers) {
      assert.equal(def.id, "wolfwire")
      allowance = (model = "example-chat") => handlers.modelAllowance({ model })
    } },
    location: { directory: process.cwd() },
    session: {
      async get({ sessionID }) {
        if (sessionID === "failed") throw new Error("private lookup details")
        return sessions.get(sessionID)
      },
      synthetic: async () => {},
      async hook(name, callback, options) {
        assert.deepEqual(options, { providerID: "wolfwire" })
        if (name !== "model.request") return void (hooks[name] = callback)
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
    return Response.json({ data: [{ id: "example-chat", allowance: {
      weekly: { percent: 17, status: "ok", resetsAt: "2099-01-01T00:00:00Z" },
    } }, { id: "tts", mode: "speech" },
      { id: "unlimited", allowance: "uncapped", protocol: "responses", model_info: { supports_output_limit: false, supports_auto_retry: false } }] })
  })
  const dispose = await wolfwire.setup(ctx)
  t.after(dispose)
  assert.deepEqual(commands, ["wolfwire"])
  for (const [sessionID, affinity] of [
    ["root", "root"], ["child-a", "root"], ["child-b", "root"],
    ["fork", "child-a"], ["child-a", "root"],
  ]) {
    const headers = { existing: "value" }
    await requestHook({ sessionID, headers })
    assert.deepEqual(headers, {
      existing: "value", "x-wolfwire-session": sessionID, "x-wolfwire-affinity": affinity,
    })
  }
  for (const sessionID of ["failed", "missing", "mismatch", "broken-fork", "invalid", "bad id"]) {
    const headers = { existing: "value" }
    await assert.rejects(requestHook({ sessionID, headers }), /^Error: Wolfwire /)
    assert.deepEqual(headers, { existing: "value" })
  }
  const meters = on(events, "meter", { signal: AbortSignal.timeout(5_000) })
  t.after(() => meters.return())
  const reloads = on(events, "reloaded", { signal: AbortSignal.timeout(5_000) })
  t.after(() => reloads.return())
  assert.equal(provider, undefined)

  signedIn = true
  events.emit("credential", { type: "credential.updated" })
  const [first] = (await reloads.next()).value
  assert.equal(first.info.name, "Wolfwire    Used:  Week 42%")
  assert.equal(provider.info.id, "wolfwire")
  assert.deepEqual(tools, ["wolfwire_voices", "wolfwire_speech"])
  assert.equal(provider.info.integrationID, "wolfwire")
  assert.equal(provider.info.settings.baseURL, BASE_URL)
  assert.equal(provider.models[0].id, "example-chat")
  for (const id of ["example-chat", "unlimited"]) {
    const event = { model: { id }, decision: { retry: true, delay: 1000 } }
    await hooks.retry(event)
    assert.equal(event.decision.retry, id === "example-chat")
  }
  for (const hook of ["context", "compaction"]) {
    const options = { maxTokens: 16384, reasoningEffort: "high" }
    await hooks[hook]({ model: { id: "example-chat" }, options })
    assert.equal(options.maxTokens, 16384)
    await hooks[hook]({ model: { id: "unlimited" }, options })
    assert.deepEqual(options, { reasoningEffort: "high" })
  }
  assert.deepEqual((await meters.next()).value, ["Wolfwire    Used:  Week 42%"])
  assert.deepEqual(await allowance(), [{ name: "weekly", percent: 17, limited: false, resetsAt: Date.parse("2099-01-01T00:00:00Z") }])
  assert.equal(await allowance("unlimited"), "uncapped")
  assert.deepEqual(await allowance("not-listed"), [])
  assert.ok(provider.models.every(model => !model.name.includes("%")))
  assert.deepEqual(provider.sourceConnection, connection)
  assert.ok(!JSON.stringify(provider).includes(key))

  endpoint = "https://gateway.example.com"
  assert.deepEqual(await allowance(), [])
  events.emit("credential", { type: "credential.updated" })
  assert.deepEqual((await reloads.next()).value, [undefined])
  const [updated] = (await reloads.next()).value
  assert.equal(updated.info.settings.baseURL, `${endpoint}/v1`)
  assert.equal(updated.info.name, "Wolfwire")
  assert.equal(updated.models[0].id, "example-chat")
  assert.deepEqual(updated.sourceConnection, connection)

  signedIn = false
  assert.deepEqual(await allowance(), [])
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
