import { BASE_URL, discover, endpointBaseURL, ID, providerID } from "./catalog.js";
import { fetchAllowance, providerName, wolfwireCommand } from "./me.js";
import { speechTools } from "./speech.js";
const REFRESH_INTERVAL = 60_000;
function validSessionID(value) {
    return typeof value === "string" && /^[!-~]+$/.test(value) && !value.includes(",");
}
export default {
    id: "opencode-wolfwire",
    async setup(ctx) {
        await ctx.integration.transform((editor) => {
            editor.update(ID, (integration) => { integration.name = "Wolfwire"; });
            editor.method.update({
                integrationID: ID,
                method: {
                    type: "key",
                    label: "Wolfwire API key",
                    form: [{
                            key: "endpoint",
                            type: "string",
                            format: "uri",
                            title: "Endpoint URL (optional)",
                            description: "Enter an HTTPS origin or /v1 base URL, or leave blank for Wolfwire's public endpoint.",
                            placeholder: BASE_URL,
                        }],
                },
            });
        });
        const controller = new AbortController();
        const signal = controller.signal;
        const active = async () => {
            const connection = await ctx.integration.connection.active(ID);
            if (connection?.type !== "credential")
                return;
            const credential = await ctx.integration.connection.resolve(connection);
            if (credential?.type !== "key" || !credential.key.trim())
                return;
            const baseURL = endpointBaseURL(credential.metadata?.endpoint);
            if (baseURL)
                return { connection, key: credential.key, baseURL };
        };
        const sameAccount = (left, right) => left?.connection.id === right?.connection.id && left?.key === right?.key && left?.baseURL === right?.baseURL;
        await ctx.session.hook("model.request", async ({ sessionID, headers }) => {
            if (!validSessionID(sessionID))
                throw new Error("Wolfwire requires a valid session ID.");
            const session = await ctx.session.get({ sessionID }).catch(() => undefined);
            if (session?.id !== sessionID)
                throw new Error("Wolfwire could not verify the current session.");
            const affinity = session.parentID ?? (session.fork == null ? session.id : session.fork.sessionID);
            if (!validSessionID(affinity))
                throw new Error("Wolfwire requires a valid session affinity.");
            headers["x-wolfwire-session"] = sessionID;
            headers["x-wolfwire-affinity"] = affinity;
        }, { providerID });
        await ctx.command.transform((editor) => {
            if (signal.aborted)
                return;
            wolfwireCommand(editor, signal, active, async (invocation, text) => {
                await ctx.session.synthetic({
                    sessionID: invocation.sessionID,
                    text,
                    metadata: { source: "wolfwire" },
                    resume: false,
                });
            });
        });
        await ctx.command.reload();
        let inventory;
        let meter;
        // The desktop gets only the validated allowance, never the connection or key.
        await ctx.rpc?.register({
            id: "wolfwire",
            methods: { modelAllowance: {
                    input: { type: "object", required: ["model"], properties: { model: { type: "string" } }, additionalProperties: false },
                    output: { anyOf: [{ const: "uncapped" }, { type: "array", items: {
                                    type: "object", additionalProperties: false,
                                    required: ["name", "percent", "limited", "resetsAt"],
                                    properties: {
                                        name: { enum: ["rolling", "weekly", "monthly"] },
                                        percent: { type: "number", minimum: 0, maximum: 100 },
                                        limited: { type: "boolean" }, resetsAt: { type: "number" },
                                    },
                                } }] },
                } },
            events: {},
        }, {
            modelAllowance: async (input) => {
                const account = await active().catch(() => undefined);
                const now = Date.now();
                if (!meter || signal.aborted || !sameAccount(account, meter.account) || now - meter.at > 2 * REFRESH_INTERVAL)
                    return [];
                const value = meter.windows.get(input.model);
                return value === "uncapped" ? value : value?.filter(w => w.resetsAt > now) ?? [];
            },
        });
        await ctx.session.hook("retry", async (event) => {
            if (inventory?.noRetry.has(event.model.id))
                event.decision = { retry: false };
        }, { providerID });
        for (const hook of ["context", "compaction"]) {
            await ctx.session.hook(hook, async ({ model, options }) => {
                if (inventory?.omitLimit.has(model.id))
                    delete options.maxTokens;
            }, { providerID });
        }
        let published = "";
        let publishedName;
        let pending = false;
        let refreshing = false;
        await ctx.provider.transform((editor) => {
            if (!inventory || signal.aborted)
                return;
            editor.add({
                info: {
                    id: providerID,
                    name: inventory.name,
                    activation: "enabled",
                    integrationID: ID,
                    package: "@opencode/ai/providers/openai-compatible",
                    settings: { baseURL: inventory.account.baseURL },
                },
                models: inventory.models,
                sourceConnection: inventory.account.connection,
            });
        });
        await ctx.tool.transform(editor => {
            if (signal.aborted || !inventory?.models.some(model => model.type === "speech"))
                return;
            const account = inventory.account;
            speechTools(editor, ctx.location.directory, signal, async () => {
                if (!sameAccount(account, await active()))
                    throw new Error("Wolfwire connection changed. Refresh and try again.");
                return account;
            });
        });
        const publish = async () => {
            if (signal.aborted)
                return;
            const signature = inventory
                ? JSON.stringify([inventory.account.connection.id, inventory.account.baseURL, inventory.models])
                : "";
            const name = inventory?.name;
            if (signature === published && name === publishedName)
                return;
            await ctx.provider.reload();
            if (signature !== published)
                await ctx.tool.reload();
            published = signature;
            publishedName = name;
        };
        const refreshOnce = async () => {
            const account = await active();
            if (signal.aborted)
                return;
            if (!sameAccount(account, inventory?.account)) {
                inventory = undefined;
                meter = undefined;
            }
            await publish();
            if (!account || signal.aborted)
                return;
            // Publish a single snapshot so pickers see the meters on the first catalog.
            const [windows, result] = await Promise.all([
                fetchAllowance(account, signal).catch(() => []),
                discover(account.key, signal, account.baseURL).catch(() => undefined),
            ]);
            if (signal.aborted)
                return;
            if (!sameAccount(account, await active())) {
                pending = true;
                return;
            }
            const name = providerName(windows);
            if (result?.models)
                inventory = { account, models: result.models, name, omitLimit: result.omitLimit, noRetry: result.noRetry };
            else if (result?.unauthorized)
                inventory = undefined;
            else if (inventory)
                inventory.name = name;
            meter = result?.models ? { account, windows: result.allowances, at: Date.now() } : undefined;
            await publish();
        };
        const refresh = async () => {
            pending = true;
            if (refreshing || signal.aborted)
                return;
            refreshing = true;
            try {
                while (pending && !signal.aborted) {
                    pending = false;
                    try {
                        await refreshOnce();
                    }
                    catch {
                        // Keep the last catalog during transient outages. Never log credentials or response bodies.
                    }
                }
            }
            finally {
                refreshing = false;
            }
        };
        void refresh();
        const timer = setInterval(() => void refresh(), REFRESH_INTERVAL);
        void (async () => {
            try {
                for await (const event of ctx.event.subscribe({ signal })) {
                    if (event.type === "credential.updated" ||
                        (event.type === "credential.switched" && event.data.integrationID === ID)) {
                        meter = undefined;
                        void refresh();
                    }
                }
            }
            catch {
                // Polling still refreshes the catalog if the event stream closes.
            }
        })();
        return () => {
            controller.abort();
            clearInterval(timer);
            inventory = undefined;
            meter = undefined;
        };
    },
};
