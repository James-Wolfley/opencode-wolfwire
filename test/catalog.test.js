import assert from "node:assert/strict"
import test from "node:test"
import { BASE_URL, discover, parseCatalog } from "../dist/catalog.js"

test("maps model metadata into exact reasoning variants and image capabilities", () => {
  const [chat, image] = parseCatalog({
    data: [
      {
        id: "example-chat",
        model_info: {
          context_window: 40_960,
          max_input_tokens: 34_816,
          max_output_tokens: 8_192,
          supports_function_calling: true,
          supports_image_input: true,
          reasoning_effort_levels: ["none", "minimal", "low", "medium", "xhigh", "low", "bad#id"],
        },
        pricing: { prompt: "0.000002", completion: "0.000005" },
      },
      {
        id: "example-image",
        mode: "image",
        model_info: { supports_image_editing: true, output_format: "png", sizes: ["1024x1024", "1536x1024"] },
      },
    ],
  })
  assert.deepEqual(chat.limit, { context: 40_960, input: 34_816, output: 8_192 })
  assert.deepEqual(chat.variants.map(({ body }) => body.reasoning_effort), ["none", "minimal", "low", "medium", "xhigh"])
  assert.equal(chat.compatibility.reasoningField, "reasoning_content")
  assert.deepEqual(chat.capabilities, { tools: true, input: ["text", "image"], output: ["text"] })
  assert.equal(chat.cost[0].input, 2)
  assert.equal(chat.cost[0].output, 5)
  assert.deepEqual(image.capabilities, { tools: false, input: ["text", "image"], output: ["image/png"] })
  assert.deepEqual(image.variants.map(({ id }) => id), ["fast", "1536x1024"])
})

test("basic discovery stays usable and does not trust routing fields from catalog entries", () => {
  const models = parseCatalog({
    data: [
      { id: "chat", package: "untrusted", settings: { baseURL: "https://example.invalid" } },
      { id: "chat" }, { id: "bad#variant" }, null,
    ],
  })
  assert.equal(models.length, 1)
  assert.equal(models[0].id, "chat")
  assert.equal(models[0].package, undefined)
  assert.equal(models[0].settings, undefined)
  assert.deepEqual(models[0].variants, [])
  assert.throws(() => parseCatalog({ error: "unavailable" }), /invalid model list/)
})

test("discovery uses one fixed endpoint, rejects redirects and treats a revoked key as unauthorized", async (t) => {
  const token = "unit-test-placeholder"
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, `${BASE_URL}/models`)
    assert.equal(options.headers.Authorization, `Bearer ${token}`)
    assert.equal(options.redirect, "error")
    return new Response("ignored", { status: 401 })
  })
  assert.deepEqual(await discover(token, new AbortController().signal), { unauthorized: true })
})
