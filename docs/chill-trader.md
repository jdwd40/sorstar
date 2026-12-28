# Chill Trader: player guide and release notes

The expansion (issue #36) is **off by default**. This page says what it adds, how to turn it on and off, and what still needs checking before it is turned on for everyone.

## The switch

- Open any page with `?expansion=on` to switch it on in that browser, and `?expansion=off` to switch it off. It is remembered as `sorstar.expansion` in localStorage.
- On also switches the space highway on (see [space-highways.md](space-highways.md)).
- It decides what is offered from then on. A flight already booked finishes on the rules it was booked under, and a debt, claim or repair already in a save stays reachable with the switch off.
- Settings for views, sound and controls are listed in [space-highways.md](space-highways.md#settings).

## What is in it

The cash and cargo strip, the market's cards, terminal and trends, and the 3D hangar are on for everyone already. The rest needs the switch.

| Feature | How to use it |
| --- | --- |
| Cash and free bays | In the header on every screen. Press it for the hold, fuel, condition and net worth. |
| Market | **Cards** or **Terminal**; each order shows its total and what it leaves. **Trend** draws 14 days of prices. |
| Hangar | Ship tab. Turn and zoom the ship; open it to see inside. |
| Ship fuel | Metered and priced at each port. The booking screen offers enough, some spare or a full tank. Flying faster burns more. |
| Upgrades | Fifty small steps each for engine and hold, bought on the Ship tab. |
| Roads | Keep left, pass right, with lanes, levels, slips and tunnels. Traffic, rush hours and roadworks vary by trip. |
| Autopilot and helm | The autopilot keeps left. One arrow key takes the helm; it warns before taking it back when nothing is touched. |
| Service stops | Pumps, garages and shops on the longer roads, each with its own prices. A fuel stop planned at booking is made by itself. |
| Cameras and radar | Warning boards come first; one receipt per offence. The autopilot is never fined. |
| Collisions and recovery | A crash gets both ships helped and you towed to port, with one itemised bill, less what insurance pays. The autopilot does not crash. |
| Running out of fuel | Warnings first, then a delivery or a tow. A fitted reserve tank can be used. |
| Insurance | Ship tab. Compare, confirm and cancel renewal. Flying uninsured is allowed. |
| Outfitting and ship sales | Ship tab: parts, shields, reserve tank, and two larger hulls with a shown trade-in. |
| Hypergates | Nextera and Telos (150 cr), Straton Core and Aurelia Prime (100 cr), plus 30 cr a loaded bay. One day, a few seconds, no fuel. |
| Debt | If you owe money, the Ship tab lists ways to pay: resale, a loan or a company job. |
| Long-haul jobs | Contracts tab at ports with a road of 6 ly or more. One at a time; no gate takes the load. |

How the numbers were chosen: [chill-balance.md](chill-balance.md).

## Turning it on for everyone

Not to be done until the checks below are accepted by the operator.

1. In `src/utils/expansion.ts`, make `readSwitch` answer on unless the query or the stored value is `off`.
2. Ship it as its own pull request. A merge to `main` deploys, through the existing workflow.
3. Browsers that chose `?expansion=off` stay off.

## Rolling back

- **Prefer switching the default back off, or fixing forward.** Revert the default change by pull request. Flights, debts and claims in saves still finish.
- **Do not redeploy a build from before save version 8 if it can be avoided.** Saves stay under `sorstar.save.v2`; the version 8 fields are optional and an older build ignores most of them. Read "Rolling back a bad release" in [space-highways.md](space-highways.md#rolling-back-a-bad-release) first.
- A tab already open keeps the old setting until it is reloaded.

## Needs a person or real hardware

None of these is covered by a script, and none is marked passed.

- Touch on a real phone, Safari and Firefox, a screen reader.
- 30 fps on a mid-range phone and integrated graphics, 60 on desktop; frame times, draw calls and memory over many hangar visits and busy roads.
- Engine sound, muted and blocked audio on a real device.
- A real-time run of a short and a ten-minute route: where the view repeats, whether the next upgrade feels in reach, whether players fly home.
- PocketBase saves, if accounts are used.
