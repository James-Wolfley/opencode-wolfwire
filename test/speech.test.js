import assert from "node:assert/strict"
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { speechTools } from "../dist/speech.js"

test("speech tools discover changes, reject stale voices and return only valid WAV files", async t => {
  const directory = await mkdtemp(join(tmpdir(), "wolfwire-"))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const tools = {}
  const ctx = { signal: t.signal }
  const baseURL = "https://custom.example.com/v1"
  speechTools({ add: tool => { tools[tool.name] = tool.execute } }, directory, t.signal,
    async () => ({ key: "test-only", baseURL }))
  let voices = ["sunny"]
  let calls = 0
  const audio = Buffer.concat([Buffer.from("RIFF....WAVE"), Buffer.alloc(64)])
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.headers.Authorization, "Bearer test-only")
    assert.equal(options.redirect, "error")
    if (url === `${baseURL}/models?include=voices`) {
      return Response.json({ data: [{ id: "chat" }, { id: "fish", mode: "speech", model_info: { voices } }] })
    }
    assert.equal(url, `${baseURL}/audio/speech`)
    assert.deepEqual(JSON.parse(options.body), {
      model: "fish", voice: "sunny", input: "hello", seed: 42, response_format: "wav",
    })
    return new Response(++calls === 1 ? audio : Buffer.alloc(64), { headers: { "Content-Type": "audio/wav" } })
  })
  assert.deepEqual(JSON.parse((await tools.wolfwire_voices({}, ctx)).content), [{ model: "fish", voices }])
  const input = { text: "hello", model: "fish", voice: "sunny", seed: 42 }
  const { content } = await tools.wolfwire_speech(input, ctx)
  assert.equal(content[1].mime, "audio/wav")
  assert.deepEqual(await readFile(new URL(content[1].uri)), audio)
  await assert.rejects(tools.wolfwire_speech(input, ctx), /invalid WAV/)
  voices = ["new"]
  await assert.rejects(tools.wolfwire_speech(input, ctx), /Unknown speech/)
  assert.equal(calls, 2)
  assert.deepEqual(await readdir(directory), [content[1].name])
})
