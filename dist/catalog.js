import { parseAllowance } from "./me.js";
export const ID = "wolfwire";
export const BASE_URL = "https://inference.jameswolfley.com/v1";
export const providerID = ID;
const safeID = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
export function endpointBaseURL(endpoint) {
    if (endpoint === undefined)
        return BASE_URL;
    if (typeof endpoint !== "string")
        return;
    const value = endpoint.trim();
    if (!value)
        return BASE_URL;
    if (!/^https:\/\//i.test(value) || /[?#\\\s]/.test(value))
        return;
    const url = URL.parse(value);
    if (!url || url.username || url.password)
        return;
    const path = url.pathname.replace(/\/+$/, "");
    if (path && !path.endsWith("/v1"))
        return;
    return `${url.origin}${path || "/v1"}`;
}
function record(value) {
    return value && typeof value === "object" && !Array.isArray(value)
        ? value : {};
}
function strings(value, pattern) {
    if (!Array.isArray(value))
        return [];
    return [...new Set(value.filter((item) => typeof item === "string" && pattern.test(item)))];
}
function tokens(value) {
    return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}
function perMillion(value) {
    const rate = typeof value === "number" || typeof value === "string" ? Number(value) * 1_000_000 : 0;
    return (Number.isFinite(rate) && rate >= 0 ? rate : 0);
}
export function parseCatalog(payload, omitLimit = new Set(), noRetry = new Set(), allowances = new Map()) {
    const { data } = record(payload);
    if (!Array.isArray(data))
        throw new Error("Wolfwire returned an invalid model list");
    const models = new Map();
    for (const item of data) {
        const entry = record(item);
        if (typeof entry.id !== "string" || !safeID.test(entry.id) || models.has(entry.id))
            continue;
        const id = entry.id;
        if (entry.allowance === "uncapped") {
            allowances.set(id, "uncapped");
        }
        else if (entry.allowance && entry.quota !== "free" && entry.quota !== "unlimited") {
            const windows = parseAllowance({ usage: record(entry.allowance) });
            if (windows.length)
                allowances.set(id, windows);
        }
        const info = record(entry.model_info);
        const label = typeof entry.name === "string" ? entry.name.trim() : "";
        const name = label && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}%]/u.test(label) ? label : id;
        const badge = entry.quota === "free" ? " Free" : entry.quota === "unlimited" ? " ∞" : "";
        const base = {
            id, modelID: id, providerID, name: name + badge,
            time: { released: 0 },
            cost: [],
            status: "active",
            enabled: true,
            limit: { context: 128_000, output: 16_384 },
        };
        if (entry.mode === "speech" || info.mode === "speech") {
            models.set(id, {
                ...base,
                type: "speech",
                package: "@opencode/ai/providers/openai-compatible/speech",
                capabilities: { tools: false, input: ["text"], output: ["audio/wav"] },
                variants: strings(info.voices, safeID).map(voice => ({
                    id: voice, settings: { voice },
                })),
            });
            continue;
        }
        if (entry.mode === "image" || info.mode === "image") {
            models.set(id, {
                ...base,
                type: "image",
                package: "@opencode/ai/providers/openai-compatible/images",
                capabilities: {
                    tools: false,
                    input: info.supports_image_editing === true ? ["text", "image"] : ["text"],
                    output: info.output_format === "png" ? ["image/png"] : ["image"],
                },
                variants: strings(info.sizes, /^[1-9]\d*x[1-9]\d*$/).map((size) => ({
                    id: (size === "1024x1024" ? "fast" : size),
                    settings: { size },
                })),
            });
            continue;
        }
        const protocol = entry.protocol === undefined ? "chat" : entry.protocol;
        const context = tokens(info.context_window) ?? tokens(info.max_input_tokens) ?? base.limit.context;
        const input = Math.min(tokens(info.max_input_tokens) ?? context, context);
        if (protocol === "embeddings" || protocol === "decisions") {
            const embedding = protocol === "embeddings";
            models.set(id, {
                ...base,
                type: embedding ? "embedding" : "decision",
                package: embedding ? "@opencode/ai/providers/openai-compatible/embeddings"
                    : "@opencode/ai/providers/openai-compatible/decisions",
                capabilities: {
                    tools: false,
                    input: !embedding && (info.supports_vision === true || info.supports_image_input === true) ? ["text", "image"] : ["text"],
                    output: [embedding ? "embedding" : "decision"],
                },
                limit: { context, input, output: tokens(info.max_output_tokens) ?? 1 },
                variants: [],
            });
            continue;
        }
        if (protocol !== "chat" && protocol !== "messages" && protocol !== "responses")
            continue;
        if (info.supports_output_limit === false)
            omitLimit.add(id);
        if (info.supports_auto_retry === false)
            noRetry.add(id);
        const levels = strings(info.reasoning_effort_levels, safeID);
        const pricing = record(entry.pricing);
        models.set(id, {
            ...base,
            ...(protocol === "messages" ? { package: "@opencode/ai/providers/anthropic-compatible" }
                : protocol === "responses" ? { package: "@opencode/ai/providers/openai-compatible/responses" } : {}),
            capabilities: {
                tools: info.supports_function_calling === true,
                input: info.supports_image_input === true || info.supports_vision === true ? ["text", "image"] : ["text"],
                output: ["text"],
            },
            variants: levels.map((effort) => ({
                id: effort,
                ...(protocol === "messages"
                    ? { settings: effort === "none" ? { thinking: { type: "disabled" } } : { thinking: { type: "adaptive" }, effort } }
                    : protocol === "responses" ? { settings: { reasoningEffort: effort } }
                        : { body: { reasoning_effort: effort } }),
            })),
            limit: {
                context,
                input,
                output: Math.min(tokens(info.max_output_tokens) ?? base.limit.output, context),
            },
            ...(protocol === "chat" && (levels.length || info.supports_reasoning === true)
                ? { compatibility: { reasoningField: "reasoning_content" } }
                : {}),
            ...(entry.pricing ? {
                cost: [{
                        input: perMillion(pricing.prompt),
                        output: perMillion(pricing.completion),
                        cache: { read: perMillion(pricing.input_cache_read), write: perMillion(pricing.input_cache_write) },
                    }],
            } : {}),
        });
    }
    return [...models.values()].sort((a, b) => a.id.localeCompare(b.id));
}
export async function discover(key, signal, baseURL = BASE_URL) {
    const response = await fetch(`${baseURL}/models?include=voices`, {
        headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    });
    if (!response.ok) {
        await response.body?.cancel();
        return { unauthorized: response.status === 401 || response.status === 403 };
    }
    const omitLimit = new Set();
    const noRetry = new Set();
    const allowances = new Map();
    return { models: parseCatalog(await response.json(), omitLimit, noRetry, allowances), omitLimit, noRetry, allowances };
}
