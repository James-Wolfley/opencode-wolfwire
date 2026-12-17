import assert from "node:assert/strict"
import test from "node:test"
import { parseAllowance, providerName, wolfwireCommand } from "../dist/me.js"

const resetsAt = "2099-02-01T00:00:00Z"
const weekly = { percent: 92, status: "ok", resetsAt }

test("one key meter prioritizes limited, then highest usage, dropping invalid or expired windows", () => {
  const header = usage => providerName(parseAllowance({ usage }))
  assert.equal(header({}), "Wolfwire")
  assert.equal(header({
    rolling: { ...weekly, percent: 101 },
    weekly: { ...weekly, percent: 4.5 },
    monthly: { ...weekly, resetsAt: "2000-02-01T00:00:00Z" },
  }), "Wolfwire")
  assert.equal(header({ weekly, monthly: { ...weekly, percent: 0 } }), "Wolfwire ▰▰▰▰▰▰▰▰▰▱ 92% used")
  assert.equal(header({ weekly, rolling: { ...weekly, percent: 80, status: "rate-limited" } }),
    "Wolfwire ▰▰▰▰▰▰▰▰▱▱ 80% used (limited until 02-01 00:00 UTC)")
  assert.equal(header({ monthly: { ...weekly, percent: 0 } }), "Wolfwire ▱▱▱▱▱▱▱▱▱▱ 0% used")
})

test("the binding limit is the last to reset, even if another window is fuller", () => {
  const windows = parseAllowance({ usage: {
    rolling: { ...weekly, status: "rate-limited", percent: 100 },
    weekly: { ...weekly, status: "rate-limited", resetsAt: "2099-02-02T09:30:00+02:00" },
    monthly: { ...weekly, percent: 99, resetsAt: "2099-03-01T00:00:00Z" },
  } })
  assert.equal(providerName(windows), "Wolfwire ▰▰▰▰▰▰▰▰▰▱ 92% used (limited until 02-02 07:30 UTC)")
})

test("allowance command reports optional windows and UTC resets for the active key", async t => {
  let command, output
  const account = { key: "test-key", baseURL: "https://example.invalid/v1" }
  t.mock.method(globalThis, "fetch", async url => {
    assert.equal(url, `${account.baseURL}/me/allowance`)
    return Response.json({ usage: { weekly } })
  })
  wolfwireCommand({ add: value => { command = value } }, t.signal, async () => account, async (_, text) => { output = text })
  await command.execute({ prompt: { text: "allowance" } })
  assert.match(output, /weekly: 92% used, resets 2099-02-01T00:00:00.000Z/)
  assert.doesNotMatch(output, /rolling|monthly|test-key/)
})
