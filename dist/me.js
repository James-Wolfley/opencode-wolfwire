const usageCounts = [
    "requests",
    "input_tokens",
    "output_tokens",
    "cached_tokens",
    "images",
    "speech_requests",
    "priced_requests",
    "unpriced_requests",
];
const limitCounts = ["concurrency", "images_per_minute", "shared_concurrency"];
function record(value) {
    return value && typeof value === "object" && !Array.isArray(value)
        ? value : undefined;
}
function count(value) {
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}
function decimal(value) {
    return typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value) ? value : undefined;
}
export function parseUsage(payload) {
    const source = record(payload);
    if (!source)
        throw new Error("Wolfwire returned invalid usage data.");
    const numbers = {};
    for (const key of usageCounts) {
        const value = count(source[key]);
        if (value === undefined)
            throw new Error("Wolfwire returned invalid usage data.");
        numbers[key] = value;
    }
    const cost = decimal(source.cost_usd);
    if (cost === undefined)
        throw new Error("Wolfwire returned invalid usage data.");
    return {
        requests: numbers.requests,
        input_tokens: numbers.input_tokens,
        output_tokens: numbers.output_tokens,
        cached_tokens: numbers.cached_tokens,
        images: numbers.images,
        speech_requests: numbers.speech_requests,
        cost_usd: cost,
        priced_requests: numbers.priced_requests,
        unpriced_requests: numbers.unpriced_requests,
    };
}
export function parseLimits(payload) {
    const source = record(payload);
    if (!source)
        throw new Error("Wolfwire returned invalid limits data.");
    const numbers = {};
    for (const key of limitCounts) {
        const value = count(source[key]);
        if (value === undefined)
            throw new Error("Wolfwire returned invalid limits data.");
        numbers[key] = value;
    }
    return {
        concurrency: numbers.concurrency,
        images_per_minute: numbers.images_per_minute,
        shared_concurrency: numbers.shared_concurrency,
    };
}
export function formatUsage(usage) {
    const cost = usage.priced_requests === 0 && usage.unpriced_requests > 0
        ? "Cost: Unpriced"
        : `Cost: $${usage.cost_usd} USD`;
    return [
        "Wolfwire usage (all time, active key)",
        `Requests: ${usage.requests}`,
        `Input tokens: ${usage.input_tokens}`,
        `Output tokens: ${usage.output_tokens}`,
        `Cached tokens: ${usage.cached_tokens}`,
        `Images: ${usage.images}`,
        `Speech requests: ${usage.speech_requests}`,
        cost,
        `Priced requests: ${usage.priced_requests} of ${usage.requests} total requests`,
        `Unpriced requests: ${usage.unpriced_requests} (not free; excluded from cost total)`,
    ].join("\n");
}
function limitLine(label, value, zeroMeaning) {
    return `${label}: ${value}${value === 0 ? ` (${zeroMeaning})` : ""}`;
}
export function formatLimits(limits) {
    return [
        "Wolfwire limits (active key)",
        limitLine("Concurrency", limits.concurrency, "profile capacity"),
        limitLine("Images per minute", limits.images_per_minute, "unlimited"),
        limitLine("Shared concurrency", limits.shared_concurrency, "profile capacity"),
    ].join("\n");
}
async function requestJSON(path, key, signal, baseURL) {
    let response;
    try {
        response = await fetch(`${baseURL}${path}`, {
            headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
            redirect: "error",
            signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        });
    }
    catch {
        // Fetch errors can include header details or request metadata. Never surface them raw.
        throw new Error("Wolfwire stats request failed.");
    }
    if (!response.ok) {
        const body = response.body;
        if (body)
            await body.cancel().catch(() => { });
        if (response.status === 401 || response.status === 403)
            throw new Error("Reconnect Wolfwire.");
        throw new Error(`Wolfwire stats request failed (HTTP ${response.status}).`);
    }
    try {
        return await response.json();
    }
    catch {
        throw new Error("Wolfwire returned invalid stats data.");
    }
}
export async function fetchUsage(key, signal, baseURL) {
    return parseUsage(await requestJSON("/me/usage", key, signal, baseURL));
}
export async function fetchLimits(key, signal, baseURL) {
    return parseLimits(await requestJSON("/me/limits", key, signal, baseURL));
}
export function parseAllowance(payload) {
    const usage = record(record(payload)?.usage);
    if (!usage)
        throw new Error("Wolfwire returned invalid allowance data.");
    const windows = [];
    for (const name of ["rolling", "weekly", "monthly"]) {
        const item = record(usage[name]);
        if (!item)
            continue;
        const percent = count(item.percent);
        if (percent === undefined || percent > 100 || (item.status !== "ok" && item.status !== "rate-limited"))
            continue;
        if (typeof item.resetsAt !== "string" || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(item.resetsAt))
            continue;
        const resetsAt = Date.parse(item.resetsAt);
        if (Number.isFinite(resetsAt))
            windows.push({ name, percent, limited: item.status === "rate-limited", resetsAt });
    }
    return windows;
}
export async function fetchAllowance(account, signal) {
    return parseAllowance(await requestJSON("/me/allowance", account.key, signal, account.baseURL));
}
export function providerName(windows) {
    const now = Date.now();
    const [current] = windows.filter(window => window.resetsAt > now)
        .sort((a, b) => Number(b.limited) - Number(a.limited)
        || (a.limited ? b.resetsAt - a.resetsAt : 0)
        || b.percent - a.percent);
    if (!current)
        return "Wolfwire";
    const filled = Math.round(current.percent / 10);
    const bar = "▰".repeat(filled) + "▱".repeat(10 - filled);
    const reset = current.limited ? ` (limited until ${new Date(current.resetsAt).toISOString().slice(5, 16).replace("T", " ")} UTC)` : "";
    return `Wolfwire ${bar} ${current.percent}% used${reset}`;
}
function formatAllowance(windows) {
    return [
        providerName(windows),
        ...windows.map(w => `${w.name}: ${w.percent}% used${w.limited ? ", rate-limited" : ""}, resets ${new Date(w.resetsAt).toISOString()}`),
        ...(!windows.length ? ["No allowance windows reported."] : []),
    ].join("\n");
}
export function wolfwireCommand(editor, lifetime, active, report) {
    editor.add({
        name: "wolfwire",
        description: "Show active key stats: /wolfwire usage, /wolfwire limits, /wolfwire allowance",
        execute: async (invocation) => {
            const command = invocation.prompt?.text?.trim().toLowerCase() ?? "";
            if (command !== "usage" && command !== "limits" && command !== "allowance") {
                throw new Error("Use /wolfwire usage or /wolfwire limits. For current windows use /wolfwire allowance.");
            }
            const account = await active();
            if (!account)
                throw new Error("Connect Wolfwire first.");
            const text = command === "allowance" ? formatAllowance(await fetchAllowance(account, lifetime))
                : command === "usage"
                    ? formatUsage(await fetchUsage(account.key, lifetime, account.baseURL))
                    : formatLimits(await fetchLimits(account.key, lifetime, account.baseURL));
            await report(invocation, text);
        },
    });
}
