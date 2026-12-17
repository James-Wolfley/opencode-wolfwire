import assert from "node:assert/strict"
import test from "node:test"
import { AI, tool } from "@opencode/ai"
import { parseCatalog } from "../dist/catalog.js"

test("catalog exposes public names and explicit quota badges, with separate non-chat types", async () => {
  const models = parseCatalog({ data: [
    { id: "a", name: "Example", quota: "free", protocol: "chat" },
    { id: "b", name: "Vector", quota: "unlimited", protocol: "embeddings" },
    { id: "c", name: "Injected 42%", protocol: "decisions" },
    { id: "d", protocol: "unknown" },
  ] })
  assert.deepEqual(models.map(m => m.name), ["Example Free", "Vector ∞", "c"])
  for (const item of models.slice(1)) {
    const { model } = await import(item.package)
    const adapter = model(item.id, { baseURL: "https://example.invalid/v1", apiKey: "fixture" })
    assert.equal(adapter.kind, item.type)
    assert.equal(item.capabilities.tools, false)
  }
})

for (const [protocol, path] of Object.entries({ chat: "chat/completions", messages: "messages", responses: "responses" })) {
  test(`${protocol} native adapter sends tools and effort, preserving HTTP errors`, async t => {
    const [item] = parseCatalog({ data: [{
      id: "demo", protocol, name: "Public name",
      model_info: { supports_function_calling: true, reasoning_effort_levels: ["high"] },
    }] })
    const { model } = await import(item.package ?? "@opencode/ai/providers/openai-compatible")
    const variant = item.variants[0]
    const baseURL = "https://example.invalid/v1"
    const adapter = model(item.modelID, { baseURL, apiKey: "fixture", ...variant.settings, body: variant.body })
    let request
    const client = AI.make({ fetch: async (url, init) => {
      if (request) return new Response("busy", { status: 429, headers: { "Retry-After": "12" } })
      request = new Request(url, init)
      return new Response("fixture failure", { status: 400 })
    } })
    t.after(() => client.dispose())
    await assert.rejects(client.generate({
      model: adapter, system: "Instructions", prompt: "Hello", affinity: "conversation",
      tools: [tool({ name: "query", description: "Query", input: { type: "object", properties: {} }, execute: async () => "result" })],
    }), /HTTP 400: fixture failure/)
    assert.equal(request.url, `${baseURL}/${path}`)
    const body = await request.json()
    await assert.rejects(client.generate({ model: adapter, prompt: "Hello" }), error => {
      assert.equal(error.isRetryable, true)
      assert.equal(error.retryAfterMs, 12_000)
      return true
    })
    assert.equal(body.model, "demo")
    assert.equal(body.stream, true)
    assert.equal(body.tools.length, 1)
    if (protocol === "messages") {
      assert.equal(request.headers.get("x-api-key"), "fixture")
      assert.equal(body.system[0].cache_control.type, "ephemeral")
      assert.equal(body.output_config.effort, "high")
      assert.equal(body.thinking.type, "adaptive")
    } else {
      assert.equal(request.headers.get("authorization"), "Bearer fixture")
      if (protocol === "responses") {
        assert.equal(body.prompt_cache_key, "conversation")
        assert.equal(body.reasoning.effort, "high")
        assert.ok(body.include.includes("reasoning.encrypted_content"))
        assert.equal(body.store, false)
      } else {
        assert.equal(body.reasoning_effort, "high")
        assert.equal(body.stream_options.include_usage, true)
      }
    }
  })
}
