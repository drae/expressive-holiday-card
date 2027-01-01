/*
 * expressive-holiday-card
 * Copyright (c) 2027 Paul Owen
 * SPDX-License-Identifier: BSD-3-Clause
 *
 * A Holiday mode button. Turning it on asks when you're back and what temperature to hold until then, and says when
 * the heating will start. Turning it off is one tap.
 *
 *   type: custom:expressive-holiday-card
 *   entity: input_boolean.holiday_mode
 *   script: script.holiday_start              # called with `back` (local date and time; left out when not known) and `hold`
 *   back: input_datetime.holiday_back
 *   known: input_boolean.holiday_back_known
 *   hold: input_number.holiday_hold           # its min, max and step are the limits
 *   phase: input_select.holiday_heating       # idle | packed | holding | warming | normal
 *   start: sensor.holiday_heating_start
 *   distance: input_number.heating_away_distance   # optional
 *   plan: house_model.plan_holiday            # optional; an action that answers { start, target, in_time } for a back and hold
 *   margin: 60                                # minutes the heating starts ahead of `plan`
 *   name: Holiday mode
 *   icon: mdi:plane-car
 *
 * Dates and times are the home's, also on a phone in another time zone.
 */
const VERSION = "0.1.0";
const MAX_DAYS = 92; // how far ahead the house model plans
const DEFAULT_HOUR = 16;
const PLAN_MS = 250;

const pad = (n) => String(n).padStart(2, "0");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
// Days are counted in UTC so no clock change can move them.
const day = (y, m, d) => Date.UTC(y, m, d) / 864e5;
const parts = (n) => { const d = new Date(n * 864e5); return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() }; };
const iso = (n) => new Date(n * 864e5).toISOString().slice(0, 10);

const SECONDARY = "color-mix(in srgb, var(--primary-text-color) 70%, transparent)";
const MUTED = "var(--secondary-text-color)";
const TILE = "var(--popupBG, var(--secondary-background-color, #28282a))";
const ON = "var(--expressive-on, rgb(90, 125, 77))";

const CSS_TEXT = `
  :host { display: block; }
  ha-card { background: none; border: none; box-shadow: none; display: flex; flex-direction: column; gap: 8px; overflow: visible;
            color: var(--primary-text-color); font-size: 14px; line-height: 1.35; font-variant-numeric: tabular-nums; }
  button { font: inherit; color: inherit; border: 0; margin: 0; cursor: pointer; -webkit-tap-highlight-color: transparent; }
  button:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  ha-icon { display: flex; opacity: .7; --mdc-icon-size: 24px; }
  .tile { position: relative; display: flex; flex-direction: column; justify-content: flex-end; align-items: flex-start; width: 100%; height: 176px;
          padding: 0 16px 16px 24px; border-radius: 32px; background: ${TILE}; text-align: left; }
  .tile i { position: absolute; top: 8px; right: 8px; width: 48px; height: 48px; border-radius: 50%; display: grid; place-items: center;
            background: var(--card-background-color, #3a3b3d); }
  .tile b { font-size: 40px; line-height: 1.1; font-weight: 400; margin-bottom: 4px; }
  .tile span { color: ${SECONDARY}; }
  .tile.on { background: ${ON}; color: #fff; }
  .tile.on i { background: color-mix(in srgb, ${ON} 80%, #000); }
  .tile.on ha-icon { opacity: 1; }
  .tile.on span { color: inherit; }
  .tile[disabled] { opacity: .4; cursor: default; }
  .panel { background: var(--gray100, #353637); border-radius: 32px; padding: 16px; }
  .mon { display: flex; align-items: center; justify-content: space-between; font-weight: 600; margin-bottom: 8px; }
  .cal { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); justify-items: center; margin-bottom: 8px; }
  .cal small { font-size: 12px; line-height: 24px; color: ${MUTED}; }
  .cal button { width: min(40px, 100%); aspect-ratio: 1; margin: auto 0; padding: 0; border-radius: 50%; background: none; }
  .cal button[disabled] { color: ${MUTED}; opacity: .5; cursor: default; }
  .cal button[aria-pressed="true"] { background: ${ON}; color: #fff; font-weight: 600; }
  .row { display: flex; align-items: center; height: 48px; padding-left: 8px; }
  .row > span { flex: 1; color: ${SECONDARY}; }
  .row output { width: 80px; text-align: center; }
  .disc { flex: none; width: 40px; height: 40px; padding: 0; border-radius: 50%; display: grid; place-items: center; background: ${TILE}; }
  .disc[disabled] { opacity: .4; cursor: default; }
  .say { display: flex; gap: 12px; align-items: center; min-height: 40px; margin: 8px 8px 0; color: ${SECONDARY}; }
  .say ha-icon { flex: none; }
  .say.hot ha-icon { color: var(--expressive-heat, #ff4500); opacity: 1; }
  .still .say { margin-top: 0; }
  .go { display: block; width: 100%; min-height: 44px; margin-top: 16px; padding: 0 16px; border-radius: 16px; background: ${ON}; color: #fff; font-weight: 500; }
  .go.q { background: ${TILE}; color: inherit; }
  .go + .go { margin-top: 8px; }
  .go[disabled] { opacity: .4; cursor: default; }
  .err { margin: 8px 8px 0; color: var(--error-color, #ff3c0a); }
`;

class ExpressiveHolidayCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" }).innerHTML = `<style>${CSS_TEXT}</style><ha-card></ha-card>`;
    this._card = this.shadowRoot.querySelector("ha-card");
    this._card.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (b && !b.disabled) this._act(...b.dataset.a.split(":"));
    });
  }

  setConfig(config) {
    for (const k of ["entity", "script", "back", "known", "hold", "phase", "start"]) {
      if (!config?.[k]) throw new Error(`Set \`${k}\``);
    }
    this._config = { name: "Holiday mode", icon: "mdi:plane-car", margin: 60, ...config };
    this._draft = null;
    this._key = null;
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    this._render();
  }

  getCardSize() {
    return 4;
  }

  disconnectedCallback() {
    clearTimeout(this._timer);
    this._draft = null; // a pop-up opens closed, and a date left from last time can't be started by accident
    this._key = null;
    this._render();
  }

  connectedCallback() {
    this._render();
  }

  // ---- State ----

  _st(k) {
    return this._hass?.states[this._config[k]];
  }

  get _on() {
    return this._st("entity")?.state === "on";
  }

  // The home's date and hour now, as [day number, hour].
  _now() {
    const f = new Intl.DateTimeFormat("en-GB", { timeZone: this._hass.config?.time_zone, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", hourCycle: "h23" });
    const p = Object.fromEntries(f.formatToParts(new Date()).map((x) => [x.type, Number(x.value)]));
    return [day(p.year, p.month - 1, p.day), p.hour];
  }

  // The helper's "2027-01-20 16:00:00" is the home's time already.
  get _saved() {
    const m = this._st("known")?.state === "on" && /^(\d+)-(\d+)-(\d+) (\d+):(\d+)/.exec(this._st("back")?.state ?? "");
    return m ? { date: day(+m[1], m[2] - 1, +m[3]), hour: +m[4], min: +m[5] } : null;
  }

  _open() {
    const s = this._on ? this._saved : null, hold = this._st("hold");
    this._draft = { date: s?.date ?? null, hour: s?.hour ?? DEFAULT_HOUR, min: s?.min ?? 0, known: !this._on || !!s, hold: Number(hold?.state) || 12 };
    const p = parts(s?.date ?? this._now()[0] + 1);
    this._view = [p.y, p.m];
    this._error = null;
    this._plan = null;
    this._ask();
  }

  // ---- Words ----

  _fmt(d, opts) {
    return new Intl.DateTimeFormat(this._hass.locale?.language ?? "en-GB", opts).format(d);
  }

  _day(n) {
    return this._fmt(n * 864e5, { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).replace(",", "");
  }

  _at(d) {
    const timeZone = this._hass.config?.time_zone;
    const t = this._fmt(d, { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    return `${this._fmt(d, { timeZone, weekday: "short", day: "numeric", month: "short" }).replace(",", "")}, ${t}`;
  }

  _unsure(hold) {
    const mi = Number(this._st("distance")?.state);
    return `Holds ${hold}°, and starts warming when you're ${mi ? `${mi} ${mi === 1 ? "mile" : "miles"} away` : "nearly home"}`;
  }

  _starts(d) {
    return d <= Date.now() ? "Not enough time to cool down and warm up again, so it stays on" : `Heating starts ${this._at(d)}`;
  }

  // [text, warming]
  get _line() {
    const d = this._draft;
    if (d) {
      if (!d.known) return [this._unsure(d.hold)];
      if (d.date === null) return ["Pick the day you're back"];
      const p = this._plan;
      if (!p) return ["Working out when the heating starts"];
      if (p.failed) return ["The heating starts in time for when you're back"];
      return [p.in_time === false ? this._starts(0) : this._starts(Date.parse(p.start) - this._config.margin * 6e4)];
    }
    const s = this._saved, phase = this._st("phase")?.state;
    if (phase === "normal") return ["The heating is on its schedule"];
    if (phase === "warming") return [s ? `Warming up for ${this._day(s.date)}, ${pad(s.hour)}:${pad(s.min)}` : "Warming up", true];
    const start = Date.parse(this._st("start")?.state);
    if (s && start) return [this._starts(start)];
    return [this._unsure(Number(this._st("hold")?.state))];
  }

  // ---- Actions ----

  _backText() {
    const d = this._draft;
    return `${iso(d.date)}T${pad(d.hour)}:${pad(d.min)}:00`;
  }

  // Asks the house model about the date on show; only the last question's answer counts.
  _ask() {
    clearTimeout(this._timer);
    const d = this._draft, q = (this._q = (this._q ?? 0) + 1);
    if (!d?.known || d.date === null) return;
    const [domain, service] = (this._config.plan ?? "").split(".");
    if (!service) { this._plan = { failed: true }; return; }
    this._timer = setTimeout(async () => {
      let plan;
      try {
        const r = await this._hass.callWS({ type: "call_service", domain, service, service_data: { back: this._backText(), hold: d.hold }, return_response: true });
        plan = r.response?.start ? r.response : { failed: true };
      } catch {
        plan = { failed: true };
      }
      if (q !== this._q || !this._draft) return;
      this._plan = plan;
      this._render();
    }, PLAN_MS);
  }

  async _start() {
    const d = this._draft;
    this._busy = true;
    this._error = null;
    this._render();
    try {
      const [domain, service] = this._config.script.split(".");
      await this._hass.callService(domain, service, { hold: d.hold, ...(d.known ? { back: this._backText() } : {}) });
      this._draft = null;
    } catch (e) {
      this._error = e?.message || "That didn't work";
    }
    this._busy = false;
    this._render();
  }

  _act(what, by) {
    const d = this._draft, n = Number(by);
    if (what === "tile") {
      if (this._on) { this._draft = null; this._hass.callService("input_boolean", "turn_off", { entity_id: this._config.entity }); }
      else if (d) this._draft = null;
      else this._open();
    } else if (what === "change") this._open();
    else if (what === "close") this._draft = null;
    else if (what === "month") {
      const m = this._view[0] * 12 + this._view[1] + n;
      this._view = [Math.floor(m / 12), m % 12];
    } else if (what === "pick") { d.date = n; d.known = true; }
    else if (what === "hour") d.hour = (d.hour + n + 24) % 24;
    else if (what === "hold") {
      const a = this._st("hold")?.attributes ?? {};
      d.hold = Math.min(a.max ?? 16, Math.max(a.min ?? 7, d.hold + n * (a.step ?? 1)));
    } else if (what === "known") d.known = !d.known;
    else if (what === "start") { this._start(); return; }
    if (["pick", "hour", "hold", "known"].includes(what)) { this._plan = null; this._ask(); }
    this._render();
  }

  // ---- Drawing ----

  _row(what, name, value, lo, hi) {
    const disc = (n, icon, word, off) => `<button class="disc" type="button" data-a="${what}:${n}" aria-label="${name}, ${word}"${off ? " disabled" : ""}><ha-icon icon="mdi:${icon}"></ha-icon></button>`;
    return `<div class="row"><span>${name}</span>${disc(-1, "minus", "less", lo)}<output>${value}</output>${disc(1, "plus", "more", hi)}</div>`;
  }

  _calendar() {
    const d = this._draft, [y, m] = this._view, [today] = this._now();
    const first = day(y, m, 1), days = day(y, m + 1, 1) - first, max = today + MAX_DAYS, ym = y * 12 + m;
    const at = (n) => { const p = parts(n); return p.y * 12 + p.m; };
    const nav = (n, icon, word, off) => `<button class="disc" type="button" data-a="month:${n}" aria-label="${word}"${off ? " disabled" : ""}><ha-icon icon="mdi:${icon}"></ha-icon></button>`;
    let h = `<div class="mon">${nav(-1, "chevron-left", "Month before", ym <= at(today))}<span>${this._fmt(first * 864e5, { timeZone: "UTC", month: "long", year: "numeric" })}</span>${nav(1, "chevron-right", "Month after", ym >= at(max))}</div><div class="cal">`;
    for (const w of ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]) h += `<small aria-hidden="true">${w}</small>`;
    const lead = (new Date(first * 864e5).getUTCDay() + 6) % 7;
    for (let i = 0; i < days; i++) {
      const n = first + i;
      h += `<button type="button" data-a="pick:${n}"${i ? "" : ` style="grid-column-start:${lead + 1}"`}${n <= today || n > max ? " disabled" : ""} aria-pressed="${d.known && n === d.date}" aria-label="${esc(this._day(n))}">${i + 1}</button>`;
    }
    return `${h}</div>`;
  }

  _html() {
    const c = this._config, s = this._st("entity"), on = this._on, d = this._draft, saved = this._saved;
    const sub = on ? (saved ? `Back ${this._day(saved.date)}, ${pad(saved.hour)}:${pad(saved.min)}` : this._st("phase") ? "Back date not set" : c.name) : c.name;
    const tile = `<button class="tile${on ? " on" : ""}" type="button" data-a="tile"${!s || s.state === "unavailable" ? " disabled" : ""} ${on ? 'aria-pressed="true"' : `aria-expanded="${!!d}"`} aria-label="${esc(`${c.name}, ${on ? `on, ${sub}` : "off"}`)}"><i><ha-icon icon="${esc(c.icon)}"></ha-icon></i><b>${on ? "On" : "Off"}</b><span>${esc(sub)}</span></button>`;
    if (!on && !d) return tile;
    const [text, hot] = this._line;
    const say = `<div class="say${hot ? " hot" : ""}" role="status"><ha-icon icon="mdi:radiator"></ha-icon><span>${esc(text)}</span></div>`;
    if (!d) return `${tile}<div class="panel still">${say}<button class="go q" type="button" data-a="change">Change</button></div>`;
    const a = this._st("hold")?.attributes ?? {}, off = this._busy || (d.known && d.date === null);
    return `${tile}<div class="panel">${this._calendar()}${d.known ? this._row("hour", "Back at", `${pad(d.hour)}:${pad(d.min)}`) : ""}${
      this._row("hold", "Hold at", `${d.hold}°`, d.hold <= (a.min ?? 7), d.hold >= (a.max ?? 16))}${say}${this._error ? `<div class="err" role="alert">${esc(this._error)}</div>` : ""}
      <button class="go" type="button" data-a="start"${off ? " disabled" : ""}>${on ? "Save" : "Start holiday"}</button>
      <button class="go q" type="button" data-a="known"${this._busy ? " disabled" : ""}>${d.known ? "Not sure when" : "Pick a date instead"}</button>${
      on ? `<button class="go q" type="button" data-a="close"${this._busy ? " disabled" : ""}>Cancel</button>` : ""}</div>`;
  }

  // Drawn whole, but only when something in it changed; focus stays on the same control.
  _render() {
    if (!this._hass || !this._config) return;
    const html = this._html();
    if (html === this._key) return;
    this._key = html;
    const a = this.shadowRoot.activeElement?.dataset?.a;
    this._card.innerHTML = html;
    if (a) this._card.querySelector(`[data-a="${a}"]`)?.focus({ preventScroll: true });
  }
}

if (!customElements.get("expressive-holiday-card")) {
  customElements.define("expressive-holiday-card", ExpressiveHolidayCard);
  window.customCards = window.customCards ?? [];
  window.customCards.push({ type: "expressive-holiday-card", name: "Expressive Holiday Card", description: "Holiday mode that asks when you're back" });
  console.info(`%c expressive-holiday-card %c ${VERSION} `, "background:#5a7d4d;color:#fff", "background:#353637;color:#fff");
}
