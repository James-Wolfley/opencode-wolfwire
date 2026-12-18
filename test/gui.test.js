import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"

test("composer meter shows personal windows and drops stale workspace replies", async () => {
  const jobs = new Set()
  const schedule = fn => { jobs.add(fn); return fn }
  const run = () => {
    const [fn] = jobs
    jobs.delete(fn)
    return fn()
  }
  const module = {}
  const ui = new Proxy({}, { get: (_, type) => (props, children) => ({ type, props, children }) })
  runInNewContext(readFileSync(new URL("../gui/init.js", import.meta.url), "utf8"), {
    module, require: id => id === "@opencode/ui" ? ui : { defineWindow: fn => fn },
    task: { signal: {}, defer: schedule, delay: (_, fn) => schedule(fn), cancel: fn => jobs.delete(fn) },
  })
  let slot, popover, opened, reply, switched
  const signal = { Connect() {} }
  let model = { providerId: "another", modelId: "shared" }
  const calls = []
  const services = {
    System: { Now: () => 0 },
    Composer: { Model: () => model, PickerChanged: signal }, Sessions: { RoutedChanged: signal },
    Popover: { Open: args => { opened = args } },
    Models: { Changed: signal },
    Server: {
      Connected: signal, OnEvent: () => ({ Connect(fn) { switched = fn } }),
      RpcAsync: (id, method, input) => { calls.push([id, method, input.model]); return reply },
    },
  }
  module.exports({
    GetService: id => services[id], CreateSignal: () => ({ Fire() {} }),
    AddSlot: spec => { slot = spec }, AddPopover: spec => { popover = spec },
  })
  const draw = (server = "local", compact = false) => slot.render({}, { server, compact })
  assert.equal(slot.at, "composer.toolbar")
  assert.equal(draw(), null)
  assert.equal(jobs.size, 0)
  model = { providerId: "wolfwire", modelId: "shared" }
  assert.equal(draw(), null)
  const rows = ["rolling", "weekly", "monthly"].map((name, i) => ({
    name, percent: 20 + i * 30, limited: false, resetsAt: (i + 1) * 3600000,
  }))
  reply = { ok: true, json: { output: rows } }
  await run()
  assert.deepEqual(calls, [["wolfwire", "modelAllowance", "shared"]])
  assert.equal(draw().props.label, "Wolfwire: 5h 20%, Week 50%, Month 80%")
  assert.equal(draw("local", true).children.length, 4)
  assert.equal(draw().children[0].props, "wolfwire")
  draw().props.onPress()
  assert.equal(opened.anchorKey, draw().props.key)
  assert.equal(opened.id, popover.id)
  assert.equal(popover.render().children.length, 3)
  rows[0].limited = rows[1].limited = true
  await run()
  assert.equal(draw().props.label, "Wolfwire: 5h 20% limited, Week 50% limited, Month 80%")
  model = { providerId: "another", modelId: "shared" }
  assert.equal(popover.render(), null)
  assert.equal(draw(), null)
  assert.equal(jobs.size, 0)
  model = { providerId: "wolfwire", modelId: "second" }
  assert.equal(draw(), null)
  reply = { ok: true, json: { output: rows.slice(1) } }
  await run()
  assert.equal(calls.at(-1)[2], "second")
  assert.equal(draw().props.label, "Wolfwire: Week 50% limited, Month 80%")
  const old = run()
  assert.equal(draw("remote"), null)
  await old
  assert.equal(draw("remote"), null)
  await run()
  switched()
  assert.equal(draw("remote"), null)
  reply = { ok: true, json: { output: "uncapped" } }
  await run()
  assert.equal(draw("remote").children[1].props, "No personal cap")
  reply = { ok: false }
  await run()
  assert.equal(draw("remote"), null)
})
