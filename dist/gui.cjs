"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
// OpenCode 2.5.1 has no picker slot. Keep the host's reactive text node
// intact so updates, teardown and clients without GUI support still work.
const selector = '[data-slot="model-dialog-header-line"]';
const labels = ["5 hours", "Weekly", "Monthly"];
function readUsage(text) {
    const match = /^Wolfwire  5h [▮▯]{7} (\d+)%  W [▮▯]{7} (\d+)%  M [▮▯]{7} (\d+)% left$/.exec(text);
    if (!match)
        return;
    const used = match.slice(1).map(left => 100 - Number(left));
    if (used.every(n => n >= 0 && n <= 100))
        return used;
}
function bars([rolling, weekly]) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.dataset.slot = "go-meter-bars";
    svg.setAttribute("width", "26");
    svg.setAttribute("height", "8");
    svg.setAttribute("viewBox", "0 0 26 8");
    svg.setAttribute("aria-hidden", "true");
    function track(percent) {
        const group = document.createElementNS(ns, "g");
        if (percent === 100)
            group.dataset.limited = "";
        svg.append(group);
        return (x, y, width, height, filled) => {
            const rect = document.createElementNS(ns, "rect");
            rect.dataset.slot = "go-meter-dash";
            if (filled)
                rect.dataset.filled = "";
            for (const [key, value] of Object.entries({ x, y, width, height }))
                rect.setAttribute(key, String(value));
            group.append(rect);
        };
    }
    const dash = track(rolling);
    const count = rolling ? Math.max(1, Math.round(rolling * 7 / 100)) : 0;
    for (let i = 0; i < 7; i++)
        dash(i * 4, 0, 2, 4, i < count);
    const line = track(weekly);
    line(0, 6, 26, 2, false);
    line(0, 6, Math.round(weekly * 26 / 100), 2, true);
    return svg;
}
function mount(line, source, values) {
    const name = document.createElement("span");
    name.textContent = "Wolfwire";
    const wrap = document.createElement("span");
    wrap.className = "ms-auto flex min-w-0 ps-2";
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.slot = "go-meter-trigger";
    const peak = Math.max(...values);
    button.dataset.state = peak === 100 ? "limited" : "used";
    const status = document.createElement("span");
    status.className = "truncate tabular-nums";
    status.textContent = `${peak}% used`;
    button.append(bars(values), status);
    const panel = document.createElement("span");
    panel.popover = "auto";
    panel.style.cssText = "position:fixed;inset:auto;margin:0;padding:12px;border:0;border-radius:8px;background:var(--v2-background-bg-layer-02,Canvas);color:var(--v2-text-text-base,CanvasText);box-shadow:0 2px 12px #0003;font-size:12px;line-height:24px";
    const rows = values.map((percent, i) => `${labels[i]}: ${percent}% used`);
    button.setAttribute("aria-label", `Wolfwire usage. ${rows.join(", ")}`);
    for (const text of rows) {
        const row = document.createElement("span");
        row.style.display = "block";
        row.textContent = text;
        panel.append(row);
    }
    button.popoverTargetElement = panel;
    button.onclick = event => event.stopPropagation();
    panel.ontoggle = () => {
        if (!panel.matches(":popover-open"))
            return;
        const r = button.getBoundingClientRect();
        panel.style.left = `${Math.max(0, r.right - panel.offsetWidth)}px`;
        panel.style.top = `${r.bottom + panel.offsetHeight > innerHeight ? r.top - panel.offsetHeight : r.bottom}px`;
    };
    wrap.append(button, panel);
    source.hidden = true;
    line.append(name, wrap);
    return () => {
        source.hidden = false;
        name.remove();
        wrap.remove();
    };
}
exports.default = {
    setup() {
        const active = new Map();
        function refresh(line) {
            const source = line.firstElementChild;
            const text = source?.textContent ?? "";
            const current = active.get(line);
            if (current && current.source === source && current.text === text && line.isConnected)
                return;
            current?.remove();
            active.delete(line);
            if (!line.isConnected || !(source instanceof HTMLElement))
                return;
            const values = readUsage(text);
            if (values)
                active.set(line, { source, text, remove: mount(line, source, values) });
        }
        const observer = new MutationObserver(records => {
            const changed = new Set();
            for (const record of records) {
                const line = (record.target instanceof Element ? record.target : record.target.parentElement)?.closest(selector);
                if (line)
                    changed.add(line);
                for (const node of record.addedNodes) {
                    if (!(node instanceof Element))
                        continue;
                    if (node.matches(selector))
                        changed.add(node);
                    node.querySelectorAll(selector).forEach(el => changed.add(el));
                }
            }
            for (const line of active.keys())
                if (!line.isConnected)
                    changed.add(line);
            changed.forEach(refresh);
        });
        document.querySelectorAll(selector).forEach(refresh);
        observer.observe(document.body, { subtree: true, childList: true, characterData: true });
        return () => {
            observer.disconnect();
            for (const entry of active.values())
                entry.remove();
            active.clear();
        };
    },
};
