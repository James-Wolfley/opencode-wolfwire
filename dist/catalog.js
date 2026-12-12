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
export function parseCatalog(payload, details = new Map()) {
    const { data } = record(payload);
    if (!Array.isArray(data))
        throw new Error("Wolfwire returned an invalid model list");
    const models = new Map();
    for (const item of data) {
        const entry = record(item);
        if (typeof entry.id !== "string" || !safeID.test(entry.id) || models.has(entry.id))
            continue;
        const id = entry.id;
        const info = record(entry.model_info ?? details.get(entry.id));
        const base = {
            id, modelID: id, providerID, name: entry.id,
            time: { released: 0 },
            cost: [],
            status: "active",
            enabled: true,
            limit: { context: 128_000, output: 16_384 },
        };
        if (entry.mode === "image") {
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
        const levels = strings(info.reasoning_effort_levels, safeID);
        const pricing = record(entry.pricing);
        const context = tokens(info.context_window) ?? tokens(info.max_input_tokens) ?? base.limit.context;
        models.set(id, {
            ...base,
            capabilities: {
                tools: info.supports_function_calling === true,
                input: info.supports_image_input === true || info.supports_vision === true ? ["text", "image"] : ["text"],
                output: ["text"],
            },
            variants: levels.map((effort) => ({
                id: effort,
                body: { reasoning_effort: effort },
            })),
            limit: {
                context,
                input: Math.min(tokens(info.max_input_tokens) ?? context, context),
                output: Math.min(tokens(info.max_output_tokens) ?? base.limit.output, context),
            },
            ...(levels.length || info.supports_reasoning === true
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
    const options = {
        headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    };
    const response = await fetch(`${baseURL}/models`, options);
    if (!response.ok) {
        await response.body?.cancel();
        return { unauthorized: response.status === 401 || response.status === 403 };
    }
    const payload = await response.json();
    const { data } = record(payload);
    const details = new Map();
    if (baseURL !== BASE_URL && Array.isArray(data) && data.some(item => {
        const entry = record(item);
        return typeof entry.id === "string" && entry.model_info == null;
    })) {
        try {
            const response = await fetch(`${baseURL}/model/info`, options);
            if (response.ok) {
                const { data: rows } = record(await response.json());
                if (Array.isArray(rows)) {
                    for (const row of rows) {
                        const { model_name, model_info } = record(row);
                        if (typeof model_name === "string")
                            details.set(model_name, model_info);
                    }
                }
            }
            else {
                await response.body?.cancel();
            }
        }
        catch {
            // Gateways without the optional metadata route still publish their basic catalog.
        }
    }
    return { models: parseCatalog(payload, details) };
}
