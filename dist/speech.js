import { randomUUID } from "node:crypto";
import { open, unlink } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { discover } from "./catalog.js";
export function speechTools(editor, directory, lifetime, active) {
    const voices = async (signal) => {
        const { key, baseURL } = await active();
        const result = await discover(key, signal, baseURL);
        if (!result.models)
            throw new Error(result.unauthorized ? "Reconnect Wolfwire." : "Wolfwire catalog unavailable.");
        return result.models.filter(m => m.type === "speech").map(m => ({
            model: String(m.id), voices: m.variants.map(v => String(v.id)),
        }));
    };
    editor.add({
        name: "wolfwire_voices",
        description: "List live Wolfwire speech models and their named voices before generating audio.",
        input: { type: "object", properties: {}, additionalProperties: false },
        execute: async (_, ctx) => ({
            content: JSON.stringify(await voices(AbortSignal.any([lifetime, ctx.signal]))),
        }),
    });
    editor.add({
        name: "wolfwire_speech",
        description: "Speak text with Wolfwire and save a new WAV in the working directory. Use wolfwire_voices to choose a model and voice.",
        input: {
            type: "object", additionalProperties: false, required: ["text", "model", "voice"],
            properties: {
                text: { type: "string", minLength: 1, description: "Exact words to speak" },
                model: { type: "string", minLength: 1 },
                voice: { type: "string", minLength: 1 },
                seed: { type: "integer", minimum: 0, maximum: 4294967295 },
            },
        },
        execute: async (args, ctx) => {
            const { text, model, voice, seed } = args;
            const signal = AbortSignal.any([lifetime, ctx.signal]);
            const entry = (await voices(signal)).find(item => item.model === model);
            if (!entry?.voices.includes(voice))
                throw new Error("Unknown speech model or voice. Refresh with wolfwire_voices.");
            const { key, baseURL } = await active();
            const response = await fetch(`${baseURL}/audio/speech`, {
                method: "POST", signal, redirect: "error",
                headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
                body: JSON.stringify({ model, voice, input: text, response_format: "wav", seed }),
            });
            if (!response.ok) {
                await response.body?.cancel();
                throw new Error(`Wolfwire speech failed (HTTP ${response.status}).`);
            }
            if (!response.body || !/^audio\/(?:x-)?wav(?:;|$)/i.test(response.headers.get("content-type") ?? "")) {
                await response.body?.cancel();
                throw new Error("Wolfwire did not return a WAV recording.");
            }
            signal.throwIfAborted();
            const name = `speech-${randomUUID()}.wav`;
            const path = join(directory, name);
            const file = await open(path, "wx+", 0o600);
            let bytes;
            try {
                try {
                    await file.writeFile(response.body, { signal });
                    bytes = (await file.stat()).size;
                    const header = Buffer.alloc(12);
                    await file.read(header, 0, header.length, 0);
                    if (bytes <= 44 || header.toString("ascii", 0, 4) !== "RIFF" || header.toString("ascii", 8) !== "WAVE") {
                        throw new Error("Wolfwire returned an invalid WAV recording.");
                    }
                }
                finally {
                    await file.close();
                }
            }
            catch (error) {
                await unlink(path).catch(() => { });
                throw error;
            }
            return { content: [
                    { type: "text", text: JSON.stringify({ path, model, voice, bytes }) },
                    { type: "file", uri: pathToFileURL(path).href, mime: "audio/wav", name },
                ] };
        },
    });
}
