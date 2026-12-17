import assert from "node:assert/strict"
import test from "node:test"
import { parseAllowance, providerName, wolfwireCommand } from "../dist/me.js"

const resetsAt = "2099-02-01T00:00:00Z"
const weekly = { percent: 92, status: "ok", resetsAt }

test("remaining bars omit invalid or expired windows and show blocked windows as empty", () => {
  const header = usage => providerName(parseAllowance({ usage }))
  assert.equal(header({}), "Wolfwire")
  assert.equal(header({
    rolling: { ...weekly, percent: 101 },
    weekly: { ...weekly, percent: 4.5 },
    monthly: { ...weekly, resetsAt: "2000-02-01T00:00:00Z" },
  }), "Wolfwire")
  assert.equal(header({ weekly, monthly: { ...weekly, percent: 0 } }), "Wolfwire  W ▮▯▯▯▯▯▯ 8%  M ▮▮▮▮▮▮▮ 100% left")
  assert.equal(header({ weekly, rolling: { ...weekly, percent: 80, status: "rate-limited" } }),
    "Wolfwire  5h ▯▯▯▯▯▯▯ 0%  W ▮▯▯▯▯▯▯ 8% left")
})

test("bars always run from five hours to week to month", () => {
  const windows = parseAllowance({ usage: {
    monthly: { ...weekly, percent: 0 },
    weekly: { ...weekly, percent: 55 },
    rolling: { ...weekly, percent: 25 },
  } })
  assert.equal(providerName(windows.reverse()), "Wolfwire  5h ▮▮▮▮▮▯▯ 75%  W ▮▮▮▯▯▯▯ 45%  M ▮▮▮▮▮▮▮ 100% left")
})

test("allowance command reports optional windows and UTC resets for the active key", async t => {
  let command, output
  const account = { key: "test-key", baseURL: "https://example.invalid/v1" }
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url, `${account.baseURL}/me/allowance`)
    return Response.json({ usage: { weekly } })
  })
  wolfwireCommand({ add: value => { command = value } }, t.signal, async () => account, async (_, text) => { output = text })
  await command.execute({})
  assert.match(output, /Wolfwire  W ▮▯▯▯▯▯▯ 8% left/)
  assert.match(output, /Weekly: 92% used, resets in .*2099-02-01 00:00 UTC/)
  const summary = output
  await command.execute({ prompt: { text: "allowance" } })
  assert.equal(output, summary)
  assert.doesNotMatch(output, /rolling|monthly|test-key/)
})
