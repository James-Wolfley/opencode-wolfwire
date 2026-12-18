const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

const labels = { rolling: "5 hours", weekly: "Weekly", monthly: "Monthly" }
const anchor = "wolfwire-allowance"

const short = { rolling: "5h", weekly: "Week", monthly: "Month" }
function bar(row, compact, violet) {
  const w = compact ? 70 : 108
  const fill = row.limited ? "status-danger" : violet
  const used = Math.round(row.percent * w / 100)
  return ui.col({ key: row.name, w, gap: 3 }, [
    ui.row({ w, justify: "between", align: "center" }, [
      ui.text(short[row.name], { size: compact ? 10 : 12, color: "text-muted" }),
      ui.text(`${row.percent}%`, { size: compact ? 10 : 12, color: row.limited ? "status-danger" : "text-chrome" }),
    ]),
    ui.box({ w, h: 5, radius: 2, fill: "surface-4" }, used ? [ui.box({ w: used, h: 5, radius: 2, fill })] : []),
  ])
}

function duration(ms) {
  const minutes = Math.max(1, Math.floor(ms / 60000))
  if (minutes >= 1440) return `${Math.floor(minutes / 1440)}d ${Math.floor(minutes / 60) % 24}h`
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
  return `${minutes}m`
}

module.exports = plugin.defineWindow(ctx => {
  const Server = ctx.GetService("Server")
  const System = ctx.GetService("System")
  const Composer = ctx.GetService("Composer")
  const Popover = ctx.GetService("Popover")
  const changed = ctx.CreateSignal()
  let scope
  let timer
  let rows = []
  let uncapped = false

  function selected() {
    const model = Composer.Model()
    return model && model.providerId === "wolfwire" ? model.modelId : undefined
  }

  function reset(next) {
    if (timer) task.cancel(timer)
    timer = null
    scope = next
    rows = []
    uncapped = false
    if (!next) return
    timer = task.defer(async function read() {
      timer = null
      if (scope !== next || selected() !== next.model) return
      let data
      try {
        const res = await Server.RpcAsync("wolfwire", "modelAllowance", { model: next.model },
          { server: next.server, directory: next.directory })
        if (res.ok && res.json) data = res.json.output
      } catch {
        // Older servers have no meter. Leave the toolbar empty.
      }
      if (scope !== next || task.signal.aborted || selected() !== next.model) return
      const now = System.Now()
      const fresh = []
      if (Array.isArray(data)) {
        for (const name of Object.keys(labels)) {
          const row = data.find(item => item && item.name === name)
          if (row && Number.isFinite(row.percent) && row.percent >= 0 && row.percent <= 100 &&
              typeof row.limited === "boolean" && Number.isFinite(row.resetsAt) && row.resetsAt > now) fresh.push(row)
        }
      }
      const visible = rows.length || fresh.length || uncapped !== (data === "uncapped")
      uncapped = data === "uncapped"
      rows = fresh
      if (visible) changed.Fire()
      let delay = 60
      for (const row of rows) delay = Math.min(delay, Math.max(1, (row.resetsAt - now) / 1000))
      timer = task.delay(delay, read)
    })
  }

  function invalidate() {
    if (!scope) return
    reset(undefined)
    changed.Fire()
  }
  Composer.PickerChanged.Connect(() => changed.Fire())
  ctx.GetService("Sessions").RoutedChanged.Connect(invalidate)
  Server.Connected.Connect(invalidate)
  Server.OnEvent("credential.updated").Connect(invalidate)
  Server.OnEvent("credential.switched").Connect(invalidate)
  ctx.GetService("Models").Changed.Connect(invalidate)

  ctx.AddSlot({
    id: "allowance", at: "composer.toolbar",
    render(view, props) {
      const model = selected()
      if (!model) {
        if (scope) reset(undefined)
        return null
      }
      if (!scope || scope.model !== model || scope.server !== props.server || scope.directory !== props.directory) {
        reset({ server: props.server, directory: props.directory, model })
      }
      const violet = view.dark ? "#9eaaff" : "#5954bf"
      if (!rows.length && !uncapped) return null
      const logo = ui.icon("wolfwire", { size: props.compact ? 16 : 22, color: violet })
      if (uncapped) return ui.row({ h: 26, gap: 6, align: "center", help: "Wolfwire: No personal cap" },
        [logo, ui.text("No personal cap", { size: 12, color: "text-muted" })])
      const label = "Wolfwire: " + rows.map(row => `${short[row.name]} ${row.percent}%${row.limited ? " limited" : ""}`).join(", ")
      const children = [logo, ...rows.map(row => bar(row, props.compact, violet))]
      return ui.row({
        key: anchor, h: 26, px: 4, gap: props.compact ? 6 : 14, align: "center", radius: 4,
        label, help: label, role: "button", focusable: true, hover: "surface-hover",
        onPress: () => Popover.Open({ id: "windows", anchorKey: anchor, triggerKey: anchor, side: "top" }),
      }, children)
    },
  })

  ctx.AddPopover({
    id: "windows", title: "Wolfwire usage", width: 288,
    render() {
      if (!scope || selected() !== scope.model || !rows.length) return null
      const now = System.Now()
      return ui.col({ w: "full", px: 12, py: 8, gap: 12 }, rows.map(row =>
        ui.col({ key: row.name, w: "full", gap: 6 }, [
          ui.row({ w: "full", justify: "between", align: "center" }, [
            ui.text(labels[row.name], { size: 13, color: "text-chrome" }),
            ui.text(`${Math.round(row.percent)}% used`, { size: 12, color: row.limited ? "status-danger" : "text-faint" }),
          ]),
          ui.progressBar({ w: "full", height: 8, value: row.percent, tone: row.limited ? "danger" : "neutral" }),
          ui.text(`Resets in ${duration(row.resetsAt - now)}`, { size: 12, color: "text-muted" }),
        ])
      ))
    },
  })
})
