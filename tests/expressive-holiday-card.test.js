const { JSDOM } = require("jsdom");
const fs = require("fs");
const dom = new JSDOM("<!doctype html><body></body>", { url: "http://localhost/", runScripts: "outside-only", pretendToBeVisual: true });
const w = dom.window;
w.eval(`customElements.define("ha-card", class extends HTMLElement {});`);
const NOW = Date.parse("2027-01-10T12:00:00Z");
w.Date.now = () => NOW;
w.eval(`{ const D = Date; window.Date = class extends D { constructor(...a) { super(...(a.length ? a : [${NOW}])); } static now() { return ${NOW}; } }; }`);
w.eval(fs.readFileSync(`${__dirname}/../expressive-holiday-card.js`, "utf8"));
const ok = (c, m) => { if (!c) { console.log("FAIL", m); process.exitCode = 1; } else console.log("ok  ", m); };
const later = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const CFG = { entity: "input_boolean.h", script: "script.holiday_start", back: "input_datetime.b", known: "input_boolean.k", hold: "input_number.t", phase: "input_select.p", start: "sensor.s", distance: "input_number.d", plan: "house_model.plan_holiday" };
let calls = [], asked = [], fail = false, answer = { start: "2027-01-20T06:00:00+00:00", target: 19, in_time: true };
const hass = (o = {}) => ({
  config: { time_zone: "Europe/London" }, locale: { language: "en-GB" },
  states: Object.fromEntries(Object.entries({ "input_boolean.h": "off", "input_datetime.b": "2027-01-01 00:00:00", "input_boolean.k": "off", "input_number.t": "12.0", "input_select.p": "idle", "sensor.s": "unknown", "input_number.d": "3.0", ...o })
    .map(([k, state]) => [k, { state, attributes: k === "input_number.t" ? { min: 7, max: 16, step: 1 } : {} }])),
  callWS: (m) => { asked.push(m); return fail ? Promise.reject(new Error("no")) : Promise.resolve({ response: answer }); },
  callService: (...a) => { calls.push(a); return fail ? Promise.reject(new Error("The return has to be in the future")) : Promise.resolve(); },
});
const mk = (o, cfg) => { const el = w.document.createElement("expressive-holiday-card"); el.setConfig({ ...CFG, ...cfg }); el.hass = hass(o); w.document.body.append(el); return el; };
const $ = (el, s) => el.shadowRoot.querySelector(s);
const tap = (el, a) => $(el, `[data-a="${a}"]`).click();
const text = (el, s) => $(el, s)?.textContent.trim();
const dayBtn = (el, n) => [...el.shadowRoot.querySelectorAll(".cal button")].find((b) => b.textContent === String(n));
const go = (el) => $(el, '[data-a="start"]');

(async () => {
  let el = mk();
  ok(text(el, ".tile b") === "Off" && text(el, ".tile span") === "Holiday mode" && !$(el, ".panel"), "off: only the button");
  tap(el, "tile");
  ok($(el, ".panel") && !calls.length, "a tap asks, and turns nothing on");
  ok(go(el).disabled && text(el, ".say") === "Pick the day you're back", "no date is chosen for you");
  ok(text(el, ".mon") === "January 2027" && dayBtn(el, 10).disabled && !dayBtn(el, 11).disabled, "tomorrow onwards");
  ok(dayBtn(el, 1).style.gridColumnStart === "5", "1 January 2027 is under Friday");
  ok($(el, '[data-a="month:-1"]').disabled, "no months gone by");
  dayBtn(el, 20).click();
  ok(dayBtn(el, 20).getAttribute("aria-pressed") === "true" && !go(el).disabled, "a picked day can be started");
  await later(300);
  ok(asked.at(-1).service_data.back === "2027-01-20T16:00:00" && asked.at(-1).service_data.hold === 12, "the model is asked in home time");
  ok(text(el, ".say") === "Heating starts Wed 20 Jan, 05:00", `an hour ahead of the model: ${text(el, ".say")}`);
  const n = asked.length;
  tap(el, "hour:1"); tap(el, "hour:1"); tap(el, "hold:1");
  await later(300);
  ok(asked.length === n + 1 && asked.at(-1).service_data.back === "2027-01-20T18:00:00" && asked.at(-1).service_data.hold === 13, "one question for a burst of taps");
  tap(el, "start"); await later();
  ok(JSON.stringify(calls.at(-1)) === JSON.stringify(["script", "holiday_start", { hold: 13, back: "2027-01-20T18:00:00" }]) && !$(el, ".panel"), "Start sends date and temperature, and closes");

  tap(el, "tile"); ok(go(el).disabled, "opening it again starts with no date");
  tap(el, "known");
  ok(!$(el, '[data-a="hour:1"]') && text(el, ".say") === "Holds 12°, and starts warming when you're 3 miles away", "not sure when");
  tap(el, "start"); await later();
  ok(JSON.stringify(calls.at(-1)[2]) === '{"hold":12}', "not sure sends no date");

  tap(el, "tile"); dayBtn(el, 11).click(); answer = { ...answer, in_time: false }; await later(300);
  ok(/stays on$/.test(text(el, ".say")), "too short a trip");
  fail = true; tap(el, "start"); await later();
  ok(text(el, ".err") === "The return has to be in the future" && $(el, ".panel") && !go(el).disabled, "an error is shown and the choice kept");
  tap(el, "hold:1"); await later(300);
  ok(/in time/.test(text(el, ".say")), "no model, no made-up time"); fail = false;
  for (let i = 0; i < 9; i++) $(el, '[data-a="hold:1"]').click();
  ok($(el, '[data-a="hold:1"]').disabled && text(el, ".row:nth-of-type(4) output") === "16°", "the helper's limits");
  for (let i = 0; i < 6; i++) $(el, '[data-a="month:1"]').click();
  ok(text(el, ".mon") === "April 2027" && !dayBtn(el, 12).disabled && dayBtn(el, 13).disabled, "92 days at most");
  el.remove(); w.document.body.append(el); ok(!$(el, ".panel"), "a closed pop-up forgets");

  const on = { "input_boolean.h": "on", "input_boolean.k": "on", "input_datetime.b": "2027-01-20 16:30:00", "sensor.s": "2027-01-20T05:00:00+00:00" };
  el = mk({ ...on, "input_select.p": "holding" });
  ok(text(el, ".tile b") === "On" && text(el, ".tile span") === "Back Wed 20 Jan, 16:30" && text(el, ".say") === "Heating starts Wed 20 Jan, 05:00", "on: back and start");
  tap(el, "change"); ok(dayBtn(el, 20).getAttribute("aria-pressed") === "true" && go(el).textContent === "Save" && text(el, ".row output") === "16:30", "Change starts from what's set");
  tap(el, "close"); ok($(el, ".still"), "Cancel");
  tap(el, "tile"); ok(calls.at(-1)[1] === "turn_off", "one tap turns it off");
  el = mk({ ...on, "input_select.p": "warming" }); ok($(el, ".say.hot") && text(el, ".say") === "Warming up for Wed 20 Jan, 16:30", "warming");
  el = mk({ ...on, "input_select.p": "normal" }); ok(text(el, ".say") === "The heating is on its schedule", "back on the schedule");
  el = mk({ "input_boolean.h": "on", "input_select.p": "packed" }); ok(text(el, ".tile span") === "Back date not set" && /3 miles/.test(text(el, ".say")), "on with no date");
  el = mk({ ...on, "input_datetime.b": "2027-07-20 16:00:00", "sensor.s": "2027-07-20T05:00:00+00:00" }); ok(text(el, ".say") === "Heating starts Tue 20 Jul, 06:00", "summer time");
  el = mk({ "input_boolean.h": "unavailable" }); ok($(el, ".tile").disabled, "unavailable");
  let threw = false; try { w.document.createElement("expressive-holiday-card").setConfig({ entity: "a.b" }); } catch { threw = true; } ok(threw, "missing options are named");
})();
