const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

const labels = { rolling: "5 hours", weekly: "Weekly", monthly: "Monthly" }
const anchor = "wolfwire-allowance"

function bars(rows) {
  const rolling = rows.find(row => row.name === "rolling")
  const weekly = rows.find(row => row.name === "weekly")
  const count = rolling && rolling.percent > 0 ? Math.max(1, Math.round(rolling.percent * 7 / 100)) : 0
  const ink = row => row && row.limited ? "status-danger" : "surface-inverse"
  const dashes = []
  for (let i = 0; i < 7; i++) {
    dashes.push(ui.box({ key: `dash-${i}`, w: 2, h: 4, fill: i < count ? ink(rolling) : "surface-4" }))
  }
  const width = weekly ? Math.round(weekly.percent * 26 / 100) : 0
  return ui.col({ w: 26, h: 8, gap: 2 }, [
    ui.row({ gap: 2, h: 4 }, dashes),
    ui.box({ w: 26, h: 2, fill: "surface-4" }, width ? [ui.box({ w: width, h: 2, fill: ink(weekly) })] : []),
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
  const I18n = ctx.GetService("I18n")
  const Popover = ctx.GetService("Popover")
  const changed = ctx.CreateSignal()
  let scope
  let timer
  let rows = []

  function reset(next) {
    if (timer) task.cancel(timer)
    scope = next
    rows = []
    timer = task.defer(async function read() {
      timer = null
      let data
      try {
        const res = await Server.RpcAsync("wolfwire", "allowance", {}, next)
        if (res.ok && res.json) data = res.json.output
      } catch {
        // Older servers have no meter. Leave the toolbar empty.
      }
      if (scope !== next || task.signal.aborted) return
      const now = System.Now()
      const fresh = []
      if (Array.isArray(data)) {
        for (const name of Object.keys(labels)) {
          const row = data.find(item => item && item.name === name)
          if (row && Number.isFinite(row.percent) && row.percent >= 0 && row.percent <= 100 &&
              typeof row.limited === "boolean" && Number.isFinite(row.resetsAt) && row.resetsAt > now) fresh.push(row)
        }
      }
      const visible = rows.length || fresh.length
      rows = fresh
      if (visible) changed.Fire()
      let delay = 60
      for (const row of rows) delay = Math.min(delay, Math.max(1, (row.resetsAt - now) / 1000))
      timer = task.delay(delay, read)
    })
  }

  function invalidate() {
    if (!scope) return
    reset({ server: scope.server, directory: scope.directory })
    changed.Fire()
  }
  Server.Connected.Connect(invalidate)
  Server.OnEvent("credential.updated").Connect(invalidate)
  Server.OnEvent("credential.switched").Connect(invalidate)
  ctx.GetService("Models").Changed.Connect(invalidate)

  ctx.AddSlot({
    id: "allowance", at: "composer.toolbar",
    render(view, props) {
      if (!scope || scope.server !== props.server || scope.directory !== props.directory) {
        reset({ server: props.server, directory: props.directory })
      }
      if (!rows.length) return null
      const now = System.Now()
      let percent = 0
      let resetAt = 0
      for (const row of rows) {
        percent = Math.max(percent, row.percent)
        if (row.limited) resetAt = Math.max(resetAt, row.resetsAt)
      }
      const status = resetAt
        ? `Resets ${I18n.Date(resetAt, resetAt - now < 86400000 ? "time" : "monthDayTime")}`
        : `${Math.round(percent)}% used`
      const label = `Wolfwire: ${status}`
      const children = [bars(rows)]
      if (!props.compact) children.push(ui.text(status, {
        size: 12, noWrap: true, color: resetAt ? "status-danger" : "text-muted",
      }))
      return ui.row({
        key: anchor, h: 20, px: 8, gap: 6, align: "center", radius: 4,
        label, help: label, role: "button", focusable: true, hover: "surface-hover",
        onPress: () => Popover.Open({ id: "windows", anchorKey: anchor, triggerKey: anchor, side: "top" }),
      }, children)
    },
  })

  ctx.AddPopover({
    id: "windows", title: "Wolfwire usage", width: 288,
    render() {
      if (!rows.length) return null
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
