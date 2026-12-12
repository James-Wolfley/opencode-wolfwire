import assert from "node:assert/strict"
import test from "node:test"
import { BASE_URL, discover, endpointBaseURL, parseCatalog } from "../dist/catalog.js"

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

test("endpoint overrides accept HTTPS origins and /v1 bases without embedded secrets or URL options", () => {
  assert.equal(endpointBaseURL(undefined), BASE_URL)
  assert.equal(endpointBaseURL("  "), BASE_URL)
  assert.equal(endpointBaseURL(" https://gateway.example.com:8443/ "), "https://gateway.example.com:8443/v1")
  assert.equal(endpointBaseURL("https://gateway.example.com/proxy/v1/"), "https://gateway.example.com/proxy/v1")
  for (const invalid of [
    "http://gateway.example.com",
    "https://user:secret@gateway.example.com/v1",
    "https://gateway.example.com/v1?key=secret",
    "https://gateway.example.com/v1#fragment",
    "https://gateway.example.com/v1/chat/completions",
    "https://",
    123,
  ]) {
    assert.equal(endpointBaseURL(invalid), undefined, String(invalid))
  }
})

test("discovery uses the selected endpoint, rejects redirects and treats a revoked key as unauthorized", async (t) => {
  const token = "unit-test-placeholder"
  const fetch = t.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.equal(options.headers.Authorization, `Bearer ${token}`)
    assert.equal(options.redirect, "error")
    return new Response("ignored", { status: 401 })
  })
  const signal = new AbortController().signal
  const override = endpointBaseURL("https://gateway.example.com")
  assert.deepEqual(await discover(token, signal), { unauthorized: true })
  assert.deepEqual(await discover(token, signal, override), { unauthorized: true })
  assert.deepEqual(fetch.mock.calls.map(({ arguments: [url] }) => url), [
    `${BASE_URL}/models`,
    "https://gateway.example.com/v1/models",
  ])
})

test("custom endpoints can fill missing chat and image metadata without adding models", async (t) => {
  const baseURL = "https://gateway.example.com/v1"
  const fetch = t.mock.method(globalThis, "fetch", async (url) => {
    if (url === `${baseURL}/models`) return Response.json({
      data: [{ id: "chat" }, { id: "image", mode: "image" }],
    })
    assert.equal(url, `${baseURL}/model/info`)
    return Response.json({ data: [
      { model_name: "chat", model_info: { context_window: 262_144, supports_function_calling: true } },
      { model_name: "image", model_info: { supports_image_editing: true, sizes: ["1024x1024"] } },
      { model_name: "unlisted", model_info: {} },
    ] })
  })
  const { models } = await discover("synthetic-key", new AbortController().signal, baseURL)
  assert.deepEqual(models.map(model => model.id), ["chat", "image"])
  assert.equal(models[0].limit.context, 262_144)
  assert.equal(models[0].capabilities.tools, true)
  assert.deepEqual(models[1].capabilities.input, ["text", "image"])
  assert.equal(models[1].variants[0].id, "fast")
  assert.equal(fetch.mock.calls[1].arguments[1].redirect, "error")
})
