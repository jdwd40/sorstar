# Living Planets

**Sorstar · Visual update 1 · Pilot design and implementation brief**  
[Source baseline](https://github.com/jdwd40/sorstar/tree/34b2c575361ccc203caf37729fc554185c783967) · [GitHub work queue](https://github.com/jdwd40/sorstar/issues?q=is%3Aissue+%22Living+Planets%22+in%3Atitle)

## What the pilot should prove

From the dock, a trader should recognise the world before reading its name, understand what makes it tick and decide what to trade. Give a player who wants to linger something worth watching. Let a player with a delivery get straight to work.

Start with **Eden Prime** and **Ironreach Colony**. They share an existing trade route and look very different from orbit. Keep the other seven destinations working as they do now. Review the pilot before expanding the art set. The dealership, surface panoramas, ship customisation, cinematic docking and space weather belong to later updates.

## A round trip

On a new game, Eden Prime turns beyond the greenhouse wheel. Clouds drift over cultivated plains. The docked header offers **View planet** alongside the usual port actions. Open it to see the world, a short history, typical exports and today's local prices. Select **Open market** and buy Food.

At Ironreach, amber loading lights travel around the ore docks. The arrival report shows the actual settlement and offers the same quick route into the market or a delivery. Open **View planet** to watch a tug tow an ore barge across the dark rock. Compare the local Metals listing with the price of the Food in your hold. If a mining strike is active, the bulletin explains which goods it affects and for how long.

On the return journey the greenhouse wheel comes back into view. The scenery should feel familiar. Market figures and bulletins should reflect the current game day.

## Screen design

| Where | Player experience |
| --- | --- |
| Docked header | Show a recognisable planet portrait, name, economy and a clear **View planet** control. Keep cash, free bays and existing market access visible. A new game starts on the usual Market tab. |
| Arrival report | Use a compact destination reveal in the existing report. Preserve the receipt, delivery status, incident or recovery details and quick actions. Never put a second mandatory screen between arrival and trading. |
| Docking (added with #156) | A ship that has flown in goes straight to the full overview, with its receipt beside the world. **Open market** is one tap; Back shows the arrival report. A ship that was towed in, or came by another way, still gets the report first. |
| Full overview | On desktop use roughly half the width for the orbital view. Give the other half to the name, economy, population, a short description, a local bulletin and trade opportunities. Put history and secondary facts below. |
| Phone | Stack a wide orbital portrait above concise facts. Aim for about one third of the usable height for the scene. Keep a direct market action in reach. Let the details scroll and support large text. |
| Return | Market and Contracts take the player straight to those existing screens. Back or Escape returns to the previous docked context with focus restored. No nested dialogs or duplicate settlement. |

Use the same overview from both entry points. Keep the existing lightweight planet icons on the sector map and compact lists. Opening the overview is optional. Its animation must never take control of navigation.

## Two worlds, two silhouettes

Use a semi-realistic style with a directional light, a clear day/night boundary, restrained glow and legible silhouettes. Layered surface detail should hold up at large size. Keep interface text on a quiet background. A ship crossing the limb gives scale. Leave stretches of stillness between passes.

| Feature | Eden Prime | Ironreach Colony |
| --- | --- | --- |
| Existing identity | Agricultural world, 4,200,000 residents | Mining colony on an asteroid, 680,000 residents |
| Ground | Blue-green water, fertile deltas, patchwork fields and mountain relief | Irregular, pitted rock, excavations, exposed mineral seams and terraced mine cuts |
| Light and motion | Thin mint atmospheric rim, drifting cloud layer, scattered night-side settlements | Hard shadows, faint dust, amber mine lights and a working industrial ring. Keep the rock airless. |
| Orbital landmark | Spoked greenhouse wheel, relay satellite and a departing produce carrier | Ring docks, ore gantries, a tug and a slow barge. The far side of the ring passes behind the body. |
| Typical exports | Food, Water | Metals, Fuel |
| Typical imports | Electronics, Medicine | Food, Water |

### Draft local histories

These are proposed flavour details. They have no effect on the economy, laws or simulation.

**Eden Prime**  
The first orchards grew in the wheel above the equator. By the time the floodplains could feed a city, three generations of gardeners had lived without rain. The wheel still keeps a cutting of every fruit tree planted on the surface.

**Ironreach Colony**  
The first miners bolted a loading ring to the rock before they built their quarters. They slept aboard the freighters queueing for ore. Every shift still begins with three amber flashes from the oldest gantry.

Candidate profile fields include climate or habitat, local administration and a short note on living conditions. For the pilot, try a temperate growers’ council on Eden and sealed habitats under a miners’ assembly at Ironreach. Keep descriptive prosperity or traffic notes clearly separate from measured figures. Omit unsupported live values.

## What the trader can trust

| Display | Source and rule |
| --- | --- |
| Identity | Read name, type, population and description from `PLANET_MAP`. Key authored history, habitat and landmark data by planet ID. Provide a generic fallback for missing entries. |
| Trade specialities | Label structural strengths as **Typical exports** and **Typical imports**. Use real commodity IDs and check the direction against the existing price modifiers. A specialty is never a guaranteed margin. |
| Local market | Read the docked market’s current listing, available stock and daily direction. Use the existing market helpers for any multi-unit quote or sale value. A single-unit listing is different from the proceeds for a full hold. |
| Local news | Use the active events for this planet and day, their actual effects and remaining days. Show a quiet-state message when none apply. An expired event must disappear. No invented price movements or future events. |
| Player context | Reuse due deliveries and the current hold where useful. Keep Navigation Array restrictions on remote forecasts. A market or delivery action navigates to the relevant screen and never executes a transaction. |

The overview is read-only. Viewing, rotating, revisiting and dismissing it cannot advance time, reroll an event, save a new arrival, change stock, settle a contract or award credits.

## Implementation notes

- **Reuse the existing paths.** See [GamePage](../src/pages/GamePage.tsx), [ArrivalReport](../src/components/ArrivalReport.tsx), [PlanetVisual](../src/components/ui/PlanetVisual.tsx), [planet palettes](../src/components/ui/planetStyle.ts) and [MarketAlert](../src/components/ui/MarketAlert.tsx). Keep the handheld layout and UI usable while art loads.
- **Share a small renderer.** Use the existing Three.js dependency. Load it on demand for the large view. Reuse the palettes and landmark design of [Eden](../src/components/flight/highway/worlds/eden.ts) and [Ironreach](../src/components/flight/highway/worlds/ironreach.ts). Avoid pulling the entire highway into a docked scene.
- **Keep motion calm.** Start with a slow spin, independent cloud motion where appropriate and occasional orbital passes. Offer drag to inspect, reset and pause. Respect reduced motion, including the game preference. Keep all information available without animation.
- **Protect performance.** Use one active overview canvas. Pause while hidden, dispose resources on close or navigation, and avoid competing with the hangar or cockpit. Reduce distant details and render resolution before compromising text. Provide a styled still or existing CSS portrait during load, on weak devices and after WebGL failure.
- **Keep saves compatible.** Derive display values from existing state. This pilot needs no new backend, game save version or economy changes. Ship assets under the existing `/sorstar/` base path.

## Build order

| Wave | Deliverable | Can start when |
| --- | --- | --- |
| 1 | World profiles and local trade information | Immediately |
| 1 | Responsive overview and docked entry point | Immediately using the current portrait and test data |
| 1 | Shared orbital renderer and low-detail fallback | Immediately using a test scene |
| 2 | Eden Prime scene | Renderer interface is ready |
| 2 | Ironreach Colony scene | Renderer interface is ready |
| 2 | Wire real data, both arrival paths and the destination reveal | The three wave 1 interfaces are available. Accept fallback art while scenes land. |
| 3 | Pilot verification and playtest | Both scenes and integration are available |

The first review is a working round trip. Keep separate modules for the data, screen, renderer and individual worlds. This allows different contributors to work without editing the same component. Coordinate shared imports and registration in the integration change.

## Pilot acceptance

1. **Recognition.** Show both worlds, once with their labels hidden. Ask the tester which is the agricultural world and which is the mining colony, and what gave it away.
2. **Trade.** Buy Food at Eden, visit Ironreach, sell, buy Metals and return. Compare prices, stock, sale proceeds, days and credits with the same trip without opening the overview. Check a quiet day and a seeded active or expiring event.
3. **Navigation.** Try a new game, reload while docked, highway arrival, a legacy arrival and recovery to a pilot port. Visit a non-pilot planet. Confirm one receipt, working market and contract shortcuts, no stranded keyboard focus and no duplicate transactions.
4. **Accessibility.** Test 360 × 740 portrait, short landscape, 1280 × 720 laptop, 200% zoom, keyboard, touch, reduced motion and a missing graphics context. Keep text readable and controls reachable.
5. **Performance.** Open and close the overview ten times, then visit the hangar and fly again. Check for duplicate loops, retained GPU resources and delays. Aim for stable 30 fps on modest hardware and 60 fps on a capable desktop. Record measured devices separately from headless checks.
6. **Regression.** Run the repository’s existing checks on Node 22. Use `npm ci`, then `npm run lint`, `npm run typecheck`, `npm run verify`, `npm run test:deploy`, `npm run build` and `npm run verify:build`.

Collect paired desktop and mobile captures, a short motion clip if possible, measured performance and the tester’s comments. Use those results to decide what to keep before commissioning the other seven worlds.
