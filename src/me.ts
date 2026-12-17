import type { CommandEditor, CommandInvocation } from "@opencode/plugin/promise/command"

export type Account = { key: string; baseURL: string }

export type Usage = {
  requests: number
  input_tokens: number
  output_tokens: number
  cached_tokens: number
  images: number
  speech_requests: number
  cost_usd: string
  priced_requests: number
  unpriced_requests: number
}

export type Limits = {
  concurrency: number
  images_per_minute: number
  shared_concurrency: number
}

const usageCounts = [
  "requests",
  "input_tokens",
  "output_tokens",
  "cached_tokens",
  "images",
  "speech_requests",
  "priced_requests",
  "unpriced_requests",
] as const

const limitCounts = ["concurrency", "images_per_minute", "shared_concurrency"] as const

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined
}

function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

function decimal(value: unknown): string | undefined {
  return typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value) ? value : undefined
}

export function parseUsage(payload: unknown): Usage {
  const source = record(payload)
  if (!source) throw new Error("Wolfwire returned invalid usage data.")
  const numbers: Partial<Record<typeof usageCounts[number], number>> = {}
  for (const key of usageCounts) {
    const value = count(source[key])
    if (value === undefined) throw new Error("Wolfwire returned invalid usage data.")
    numbers[key] = value
  }
  const cost = decimal(source.cost_usd)
  if (cost === undefined) throw new Error("Wolfwire returned invalid usage data.")
  return {
    requests: numbers.requests!,
    input_tokens: numbers.input_tokens!,
    output_tokens: numbers.output_tokens!,
    cached_tokens: numbers.cached_tokens!,
    images: numbers.images!,
    speech_requests: numbers.speech_requests!,
    cost_usd: cost,
    priced_requests: numbers.priced_requests!,
    unpriced_requests: numbers.unpriced_requests!,
  }
}

export function parseLimits(payload: unknown): Limits {
  const source = record(payload)
  if (!source) throw new Error("Wolfwire returned invalid limits data.")
  const numbers: Partial<Record<typeof limitCounts[number], number>> = {}
  for (const key of limitCounts) {
    const value = count(source[key])
    if (value === undefined) throw new Error("Wolfwire returned invalid limits data.")
    numbers[key] = value
  }
  return {
    concurrency: numbers.concurrency!,
    images_per_minute: numbers.images_per_minute!,
    shared_concurrency: numbers.shared_concurrency!,
  }
}

export function formatUsage(usage: Usage): string {
  const cost = usage.priced_requests === 0 && usage.unpriced_requests > 0
    ? "Cost: Unpriced"
    : `Cost: $${usage.cost_usd} USD`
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
  ].join("\n")
}

function limitLine(label: string, value: number, zeroMeaning: string) {
  return `${label}: ${value}${value === 0 ? ` (${zeroMeaning})` : ""}`
}

export function formatLimits(limits: Limits): string {
  return [
    "Wolfwire limits (active key)",
    limitLine("Concurrency", limits.concurrency, "profile capacity"),
    limitLine("Images per minute", limits.images_per_minute, "unlimited"),
    limitLine("Shared concurrency", limits.shared_concurrency, "profile capacity"),
  ].join("\n")
}

async function requestJSON(path: string, key: string, signal: AbortSignal, baseURL: string): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(`${baseURL}${path}`, {
      headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
    })
  } catch {
    // Fetch errors can include header details or request metadata. Never surface them raw.
    throw new Error("Wolfwire stats request failed.")
  }
  if (!response.ok) {
    const body = response.body
    if (body) await body.cancel().catch(() => {})
    if (response.status === 401 || response.status === 403) throw new Error("Reconnect Wolfwire.")
    throw new Error(`Wolfwire stats request failed (HTTP ${response.status}).`)
  }
  try {
    return await response.json()
  } catch {
    throw new Error("Wolfwire returned invalid stats data.")
  }
}

export async function fetchUsage(key: string, signal: AbortSignal, baseURL: string): Promise<Usage> {
  return parseUsage(await requestJSON("/me/usage", key, signal, baseURL))
}

export async function fetchLimits(key: string, signal: AbortSignal, baseURL: string): Promise<Limits> {
  return parseLimits(await requestJSON("/me/limits", key, signal, baseURL))
}

type Window = { name: string; percent: number; limited: boolean; resetsAt: number }

export function parseAllowance(payload: unknown): Window[] {
  const usage = record(record(payload)?.usage)
  if (!usage) throw new Error("Wolfwire returned invalid allowance data.")
  const windows: Window[] = []
  for (const name of ["rolling", "weekly", "monthly"]) {
    const item = record(usage[name])
    if (!item) continue
    const percent = count(item.percent)
    if (percent === undefined || percent > 100 || (item.status !== "ok" && item.status !== "rate-limited")) continue
    if (typeof item.resetsAt !== "string" || !/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(item.resetsAt)) continue
    const resetsAt = Date.parse(item.resetsAt)
    if (Number.isFinite(resetsAt)) windows.push({ name, percent, limited: item.status === "rate-limited", resetsAt })
  }
  return windows
}

export async function fetchAllowance(account: Account, signal: AbortSignal) {
  return parseAllowance(await requestJSON("/me/allowance", account.key, signal, account.baseURL))
}

export function providerName(windows: Window[]) {
  const now = Date.now()
  const meters: string[] = []
  for (const [name, label] of Object.entries({ rolling: "5h", weekly: "W", monthly: "M" })) {
    const window = windows.find(w => w.name === name && w.resetsAt > now)
    if (!window) continue
    const left = window.limited ? 0 : 100 - window.percent
    // Reserve completely empty and full bars for the exact endpoints.
    const filled = left === 0 ? 0 : left === 100 ? 7 : Math.max(1, Math.min(6, Math.round(left * 7 / 100)))
    const bar = "▮".repeat(filled) + "▯".repeat(7 - filled)
    meters.push(`${label} ${bar} ${left}%`)
  }
  return meters.length ? `Wolfwire  ${meters.join("  ")} left` : "Wolfwire"
}

function formatAllowance(all: Window[]) {
  const now = Date.now()
  const windows = all.filter(w => w.resetsAt > now)
  return [
    providerName(windows),
    ...windows.map(w => {
      const minutes = Math.ceil((w.resetsAt - now) / 60000)
      const duration = [Math.floor(minutes / 1440) + "d", Math.floor(minutes / 60) % 24 + "h", minutes % 60 + "m"]
        .filter(part => !part.startsWith("0")).slice(0, 2).join(" ")
      const label = w.name === "rolling" ? "5 hours" : w.name === "weekly" ? "Weekly" : "Monthly"
      return `- ${label}: ${w.percent}% used${w.limited ? ", rate-limited" : ""}, resets in ${duration} (${new Date(w.resetsAt).toISOString().slice(0, 16).replace("T", " ")} UTC)`
    }),
    ...(!windows.length ? ["No allowance windows reported."] : []),
  ].join("\n")
}

export function wolfwireCommand(
  editor: CommandEditor,
  lifetime: AbortSignal,
  active: () => Promise<Account | undefined>,
  report: (invocation: CommandInvocation, text: string) => Promise<void>,
) {
  editor.add({
    name: "wolfwire",
    description: "Show remaining quota and resets. Also: /wolfwire usage, /wolfwire limits, /wolfwire allowance",
    execute: async (invocation) => {
      const command = invocation.prompt?.text?.trim().toLowerCase() || "allowance"
      if (command !== "usage" && command !== "limits" && command !== "allowance") {
        throw new Error("Use /wolfwire usage or /wolfwire limits. For current windows use /wolfwire allowance.")
      }
      const account = await active()
      if (!account) throw new Error("Connect Wolfwire first.")
      const text = command === "allowance" ? formatAllowance(await fetchAllowance(account, lifetime))
        : command === "usage"
        ? formatUsage(await fetchUsage(account.key, lifetime, account.baseURL))
        : formatLimits(await fetchLimits(account.key, lifetime, account.baseURL))
      await report(invocation, text)
    },
  })
}
