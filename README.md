# Expressive Holiday Card

A Holiday mode button for Home Assistant. Turning it on asks when you're back and what temperature to hold until then, and says when the heating will start. Turning it off is one tap.

It only collects the answer. A script of yours does the work: it gets `hold` and, when the date is known, `back` (local date and time), and turns the holiday toggle on. The heating itself belongs in your automations.

```yaml
type: custom:expressive-holiday-card
entity: input_boolean.holiday_mode
script: script.holiday_start
back: input_datetime.holiday_back
known: input_boolean.holiday_back_known      # on when `back` counts
hold: input_number.holiday_hold              # its min, max and step are the limits
phase: input_select.holiday_heating          # idle, packed, holding, warming or normal
start: sensor.holiday_heating_start          # timestamp
distance: input_number.heating_away_distance # optional
plan: house_model.plan_holiday               # optional
margin: 60                                   # minutes ahead of the plan
```

`plan` is an action that answers a `back` and `hold` with `start` and `in_time`, so the start can be shown while choosing. Dates are the home's, also on a phone in another time zone. At most 92 days ahead.

Theme variables: `--expressive-on`, `--expressive-heat`, `--popupBG`, `--gray100`.

Tests: `npm test`.
