import assert from "node:assert/strict"
import test from "node:test"
import {
  fetchLimits,
  fetchUsage,
  formatLimits,
  formatUsage,
  parseLimits,
  parseUsage,
  wolfwireCommand,
} from "../dist/me.js"

const usagePayload = {
  requests: 20,
  input_tokens: 3456,
  output_tokens: 789,
  cached_tokens: 100,
  images: 2,
  speech_requests: 1,
  cost_usd: "0.123400",
  priced_requests: 9,
  unpriced_requests: 3,
}

const limitsPayload = {
  concurrency: 4,
  images_per_minute: 60,
  shared_concurrency: 0,
}

function register(active, report, signal = new AbortController().signal) {
  const commands = {}
  wolfwireCommand(
    { add: command => { commands[command.name] = command } },
    signal,
    active,
    report,
  )
  return commands.wolfwire
}

test("formats human labels, exact decimal cost coverage, and unpriced versus free", () => {
  const usage = parseUsage({ ...usagePayload, priority: "high", secret: "ignored" })
  assert.deepEqual(usage, usagePayload)
  assert.equal(formatUsage(usage), [
    "Wolfwire usage (all time, active key)",
    "Requests: 20",
    "Input tokens: 3456",
    "Output tokens: 789",
    "Cached tokens: 100",
    "Images: 2",
    "Speech requests: 1",
    "Cost: $0.123400 USD",
    "Priced requests: 9 of 20 total requests",
    "Unpriced requests: 3 (not free; excluded from cost total)",
  ].join("\n"))

  const exact = parseUsage({
    ...usagePayload,
    requests: 2,
    priced_requests: 2,
    unpriced_requests: 0,
    cost_usd: "9007199254740993.000001",
  })
  assert.equal(exact.cost_usd, "9007199254740993.000001")
  const exactText = formatUsage(exact)
  assert.match(exactText, /Cost: \$9007199254740993\.000001 USD/)
  assert.match(exactText, /Priced requests: 2 of 2 total requests/)
  assert.match(exactText, /Unpriced requests: 0 \(not free; excluded from cost total\)/)

  const limits = parseLimits({ ...limitsPayload, priority: 99, queue_priority: "high" })
  assert.deepEqual(limits, limitsPayload)
  assert.equal(formatLimits(limits), [
    "Wolfwire limits (active key)",
    "Concurrency: 4",
    "Images per minute: 60",
    "Shared concurrency: 0 (profile capacity)",
  ].join("\n"))
  assert.ok(!formatLimits(limits).includes("priority"))
})

test("uses gateway priced_requests without counting failed or cancelled requests as priced", () => {
  const usage = parseUsage({
    ...usagePayload,
    requests: 30,
    priced_requests: 4,
    unpriced_requests: 2,
  })
  const text = formatUsage(usage)
  assert.match(text, /Priced requests: 4 of 30 total requests/)
  assert.ok(!text.includes("28 of 30"))
  assert.match(text, /Unpriced requests: 2 \(not free; excluded from cost total\)/)
})

test("shows Cost: Unpriced when there are unpriced successes and no priced requests", () => {
  const onlyUnpriced = parseUsage({
    ...usagePayload,
    requests: 5,
    priced_requests: 0,
    unpriced_requests: 2,
    cost_usd: "0.000000",
  })
  assert.equal(formatUsage(onlyUnpriced), [
    "Wolfwire usage (all time, active key)",
    "Requests: 5",
    "Input tokens: 3456",
    "Output tokens: 789",
    "Cached tokens: 100",
    "Images: 2",
    "Speech requests: 1",
    "Cost: Unpriced",
    "Priced requests: 0 of 5 total requests",
    "Unpriced requests: 2 (not free; excluded from cost total)",
  ].join("\n"))

  const noPriceableSuccess = parseUsage({
    ...usagePayload,
    requests: 3,
    priced_requests: 0,
    unpriced_requests: 0,
    cost_usd: "0.000000",
  })
  const noSuccessText = formatUsage(noPriceableSuccess)
  assert.match(noSuccessText, /Cost: \$0\.000000 USD/)
  assert.match(noSuccessText, /Priced requests: 0 of 3 total requests/)
})

test("formats zero concurrency and shared limits as profile capacity and zero images as unlimited", () => {
  assert.equal(formatLimits({
    concurrency: 0,
    images_per_minute: 0,
    shared_concurrency: 0,
  }), [
    "Wolfwire limits (active key)",
    "Concurrency: 0 (profile capacity)",
    "Images per minute: 0 (unlimited)",
    "Shared concurrency: 0 (profile capacity)",
  ].join("\n"))
  assert.equal(formatLimits({
    concurrency: 2,
    images_per_minute: 0,
    shared_concurrency: 1,
  }), [
    "Wolfwire limits (active key)",
    "Concurrency: 2",
    "Images per minute: 0 (unlimited)",
    "Shared concurrency: 1",
  ].join("\n"))
})

test("rejects malformed usage and limits payloads", () => {
  for (const invalid of [
    null,
    [],
    { ...usagePayload, requests: undefined },
    { ...usagePayload, requests: -1 },
    { ...usagePayload, input_tokens: 1.5 },
    { ...usagePayload, output_tokens: "1" },
    { ...usagePayload, priced_requests: undefined },
    { ...usagePayload, priced_requests: -1 },
    { ...usagePayload, priced_requests: 1.5 },
    { ...usagePayload, priced_requests: "9" },
    { ...usagePayload, cost_usd: "1.2.3" },
    { ...usagePayload, cost_usd: 1.2 },
    { ...usagePayload, cost_usd: "-1" },
    { ...usagePayload, cost_usd: "1e-3" },
  ]) {
    assert.throws(() => parseUsage(invalid), /invalid usage data/)
  }
  for (const invalid of [
    null,
    [],
    { ...limitsPayload, concurrency: undefined },
    { ...limitsPayload, concurrency: -1 },
    { ...limitsPayload, images_per_minute: 1.5 },
    { ...limitsPayload, shared_concurrency: "0" },
    { ...limitsPayload, priority: 1, concurrency: "2" },
  ]) {
    assert.throws(() => parseLimits(invalid), /invalid limits data/)
  }
})

test("fetches usage and limits with the active credential and rejects redirects", async (t) => {
  const key = "unit-test-placeholder"
  const baseURL = "https://gateway.example.com/v1"
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.headers.Authorization, `Bearer ${key}`)
    assert.equal(options.headers.Accept, "application/json")
    assert.equal(options.redirect, "error")
    assert.ok(options.signal instanceof AbortSignal)
    if (url === `${baseURL}/me/usage`) return Response.json(usagePayload)
    assert.equal(url, `${baseURL}/me/limits`)
    return Response.json(limitsPayload)
  })
  const signal = new AbortController().signal
  assert.deepEqual(await fetchUsage(key, signal, baseURL), usagePayload)
  assert.deepEqual(await fetchLimits(key, signal, baseURL), limitsPayload)
  assert.deepEqual(fetch.mock.calls.map(({ arguments: [url] }) => url), [
    `${baseURL}/me/usage`,
    `${baseURL}/me/limits`,
  ])
})

test("treats revoked keys as reconnect and hides response bodies from errors", async (t) => {
  const key = "unit-test-placeholder"
  const baseURL = "https://gateway.example.com/v1"
  t.mock.method(globalThis, "fetch", async () => new Response("private detail", { status: 401 }))
  const unauthorized = await fetchUsage(key, new AbortController().signal, baseURL).catch(error => error)
  assert.ok(unauthorized instanceof Error)
  assert.equal(unauthorized.message, "Reconnect Wolfwire.")
  assert.ok(!unauthorized.message.includes(key))

  t.mock.method(globalThis, "fetch", async () => new Response("private detail", { status: 500 }))
  const failed = await fetchLimits(key, new AbortController().signal, baseURL).catch(error => error)
  assert.ok(failed instanceof Error)
  assert.equal(failed.message, "Wolfwire stats request failed (HTTP 500).")
  assert.ok(!failed.message.includes("private detail"))

  t.mock.method(globalThis, "fetch", async () => new Response("not json", { status: 200 }))
  await assert.rejects(fetchUsage(key, new AbortController().signal, baseURL), /invalid stats data/)

  t.mock.method(globalThis, "fetch", async (url, options) => {
    throw new TypeError(`Invalid header value for Authorization: Bearer ${options.headers.Authorization ?? key} ${url}`)
  })
  const raw = await fetchUsage(key, new AbortController().signal, baseURL).catch(error => error)
  assert.ok(raw instanceof Error)
  assert.equal(raw.message, "Wolfwire stats request failed.")
  assert.ok(!raw.message.includes(key))
  assert.ok(!raw.message.includes(baseURL))
})

test("sanitizes fetch errors thrown for an invalid header credential", async (t) => {
  const key = "unit\nplaceholder-secret"
  t.mock.method(globalThis, "fetch", async () => {
    throw new TypeError(`Invalid value "${key}" for header`)
  })
  const error = await fetchLimits(key, new AbortController().signal, "https://gateway.example.com/v1").catch(error => error)
  assert.ok(error instanceof Error)
  assert.equal(error.message, "Wolfwire stats request failed.")
  assert.ok(!error.message.includes(key))
})

test("registers the native wolfwire command and reports usage or limits without a model call", async (t) => {
  const key = "unit-test-placeholder"
  const baseURL = "https://gateway.example.com/v1"
  const reported = []
  const invocation = { sessionID: "session-1", prompt: { text: "" }, delivery: "steer" }
  const fetch = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.headers.Authorization, `Bearer ${key}`)
    assert.equal(options.method, undefined)
    if (url === `${baseURL}/me/usage`) return Response.json({ ...usagePayload, priority: 2 })
    assert.equal(url, `${baseURL}/me/limits`)
    return Response.json({ ...limitsPayload, priority: 2 })
  })
  const active = async () => ({ key, baseURL })
  const report = async (input, text) => { reported.push({ input, text }) }
  const command = register(active, report)
  assert.equal(command.name, "wolfwire")
  assert.match(command.description, /\/wolfwire usage/)
  assert.match(command.description, /\/wolfwire limits/)

  await command.execute({ ...invocation, prompt: { text: "  UsAgE " } })
  await command.execute({ ...invocation, prompt: { text: "limits" } })
  assert.equal(reported.length, 2)
  assert.deepEqual(reported[0].input, { ...invocation, prompt: { text: "  UsAgE " } })
  assert.match(reported[0].text, /^Wolfwire usage \(all time, active key\)\nRequests: 20\n/)
  assert.match(reported[0].text, /Cost: \$0\.123400 USD/)
  assert.match(reported[0].text, /Priced requests: 9 of 20 total requests/)
  assert.match(reported[1].text, /^Wolfwire limits \(active key\)\nConcurrency: 4\nImages per minute: 60\nShared concurrency: 0 \(profile capacity\)$/)
  for (const item of reported) {
    assert.ok(!item.text.includes(key))
    assert.ok(!item.text.includes("priority"))
  }
  assert.deepEqual(fetch.mock.calls.map(({ arguments: [url] }) => url), [
    `${baseURL}/me/usage`,
    `${baseURL}/me/limits`,
  ])
})

test("explains missing connections and unsupported subcommands", async () => {
  const reported = []
  const command = register(async () => undefined, async (_, text) => { reported.push(text) })
  await assert.rejects(command.execute({
    sessionID: "session-1", prompt: { text: "usage" }, delivery: "steer",
  }), /Connect Wolfwire first/)
  await assert.rejects(command.execute({
    sessionID: "session-1", prompt: { text: "" }, delivery: "steer",
  }), /\/wolfwire usage or \/wolfwire limits/)
  await assert.rejects(command.execute({
    sessionID: "session-1", prompt: { text: "status" }, delivery: "steer",
  }), /\/wolfwire usage or \/wolfwire limits/)
  assert.deepEqual(reported, [])
})
