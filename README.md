# Sorstar

A single-player space trading MVP. Buy low in one star system, jump your ship across the galaxy, sell high, and reinvest your credits in bigger holds, faster engines, and market intelligence — until your net worth reaches the goal.

## How to play

1. `npm install`
2. `npm run dev`
3. Open the local URL, click **New Game**, and start trading.

The loop: **Buy** a commodity at a planet where it's cheap → **Travel** to a planet where it's expensive → **Sell** for profit → repeat. Spend your earnings in the **Ship** tab on cargo capacity, engine efficiency, and a navigation array that unlocks trade-lead intel. A flight log in the **Log** tab records every move.

## Game model

- 8 commodities whose prices drift from base prices depending on planet price modifiers, local stock levels, and a deterministic per-planet/per-day random factor.
- Market prices react to you: buying drains stock and pushes the price up, selling restocks and pushes it down, and **you trade at the settled price, not the listed one**. A trade walks the book unit by unit, so every unit of a large order pays the going rate as your own order moves the market — a 1-unit buy fills at exactly the displayed price, and 100 units cost noticeably more per unit than one. Splitting an order into smaller ones buys you nothing: a 100-unit order and a hundred 1-unit orders cost identical credits. Price cells are colour-banded (cheap/fair/dear) with day-over-day ▲/▼ arrows.
- **Markets drift.** Each market also carries a daily swing of up to ±10% around its structural value, so waiting is a real option and no price is knowable for certain. This is what makes a jump a judgement rather than arithmetic: you can see what you will *pay* at the origin, but what you will *get* on arrival is a forecast.
- **News moves prices.** Ten temporary market events — crop failures and bumper harvests, water shortages, fuel crises, mining strikes and mineral discoveries, tech expos, medical emergencies, luxury festivals, crystal discoveries — bend one commodity at one planet by 25–45% for 3–8 days. Events arrive deterministically (25% chance a day, never more than 3 at once in the sector, never two touching the same commodity on the same planet), are listed while you're standing on the affected planet, show as a ⚠ on every destination that is currently running one, and are written to the log as they start and end. They are a *multiplier on the same pricing path* every trade already uses, not a second economy: quotes, the stock drain on a big order, drift and impact pricing all keep working unchanged, so an event can't be dodged by splitting an order. Intel prices an event it can already see — and only if it will still be running when you arrive — so a shortage at the far end moves the forecast rather than surprising you, while one that runs out in transit is ignored. Nothing is scheduled ahead: only events currently running are stored, and they are derived from the day they started, so the same save rolled forward twice reaches the same market.
- Each jump costs fuel (`distance in ly × credits/ly`) and advances the in-game calendar; markets are re-priced per day travelled. Travel is always confirmed first, with a warp animation and an arrival report pricing your hold at what it would actually fetch there.
- **Travel encounters.** Roughly one jump in four runs into something — a distress call, a drifting cargo pod, a raider's demand, engine trouble, a debris field, a merchant convoy, a navigation anomaly, a customs patrol, a science probe, a fuel cache. One encounter per journey at most, rolled when the ship leaves, and every roll is a pure function of that flight (origin, destination, day, trips made), so a save reloaded mid-jump resumes the same encounter with the same options and the same outcome; there is no reroll button and no `Math.random`. The chance is 20% plus 2% per day in transit, capped at 30%, so a long haul is slightly more likely to be interesting than a hop next door. An interrupted jump is the same jump with a checkpoint in it: fuel is charged and the trip is counted at departure, the days already flown are advanced, and the ship waits **mid-jump** in a modal that cannot be dismissed, because the ship is between planets and every other action is refused until it lands. Answering applies the outcome and flies the rest of the flight, so the arrival report is the ordinary one, with a line saying what happened in transit.
- **An encounter is a choice with a cost you can see.** At least two choices are always offered and at least one is always open: a payment you cannot afford is refused and its button says so, and a hold with no room cannot be filled. Quoted payments are exact and identical on a reloaded save; uncertain ones (a shake-down, a repair bill) are described as a gamble, and any loss is drawn within what you actually hold, so a raider can never leave you in the red. **A delay costs a real day**, charged through the ordinary clock, so markets re-price, market events age and a contract deadline can be missed because of something that happened in transit. Salvaged cargo enters the hold at a **cost basis of 0** — it was found, not bought — blended into any basis already held, so net worth does not jump because the player picked something up; a convoy pallet is bought at a 60–80% discount to the market being left and is booked at the price paid. No encounter creates a market event, restocks a market or books trading profit: it touches credits, the hold and the calendar, and nothing else.
- Waiting a day at a planet charges **daily upkeep** of `1 + cargo + engine + 2× nav` credits (capped at 13), so a bigger ship is more expensive to keep. Fuel already prices travel days, so jumps are never charged upkeep on top. If you can't cover the bill it is charged down to whatever credits you have left, so waiting can never strand you. The Ship tab shows the running rate.
- Upgrades are tiered and capped: Cargo Hold (up to 100 units), Warp Engine (fuel cost down to 1.5 cr/ly), Navigation Array (market intel). Intel ranks trade leads by **expected** profit and brackets each one with a forecast range for the arrival price plus an explicit worst case — it tells you where a market is trending, not where it will open. The forecast is honest rather than flattering: measured over hundreds of simulated runs it lands within a couple of percent of the quoted expectation, erring on the cautious side.
- Win condition: reach **100,000 cr** net worth — cash + the **cost** of your cargo + value invested in upgrades — *and* have sold goods at a realised profit. Cargo is valued at what you paid, not at local market prices, so net worth reflects money actually made rather than riding the market's day-to-day swings. Once won, you keep playing in a legend-hero game.
- **Every figure the UI quotes comes from the same helper the transaction uses.** The Trade tab's sell button, the Ship tab's hold table and the arrival report all read one `saleValue`, so the number on screen is the number credited. Valuing a load by the *listed* price (`qty × price`) looks equivalent and overstates a full hold by double digits, because the listed price is the price of the next unit and ignores the impact of the load itself.
- **Delivery contracts.** A second, small economy on top of the market: the board offers up to 3 jobs at your current planet, and you can carry up to 2 at once. Each contract is a promise to carry `N` of a commodity to another planet by a fixed deadline, for a fixed fee. Accepting a contract moves nothing — no cargo, no credits, no market stock. You still buy the load yourself at the origin market (like any other trade). You fly it there, and you hand it over explicitly at the destination — arriving does not complete anything. The reward is set at the moment the offer is generated, covers the estimated goods plus fuel and a deterministic 20–40% premium, and is never re-priced if the market moves. Contracts that miss their deadline fail (cargo and credits remain yours; only the fee is lost), and are logged and dropped. Completed contracts add to `contractsCompleted` and `contractRevenue`; failed add to `contractsFailed`. Contract revenue is tracked separately from trading profit because the goods were still bought and sold in the sense of fulfilling an order — the fee is not a trading margin. The board refills only when offers are taken, when they expire, or when you move to a different planet; it never regenerates on render.
- Stats name what they measure. **Trading profit** is what sales paid out less what the goods cost — it is not "total profit": fuel, upkeep and upgrades are running costs of the business, not the result of trading it, and they show up in net worth instead. A loss is recorded as a negative, not clamped away. The win screen reports **peak** net worth (the figure you actually won on), and "units traded" counts a unit each time it crosses a market.
- Upgrades report the new total *and* what it changed: buying the 12 → 20 hold tier says `Cargo Hold Lv1 — 20 units (+8)`, not `(+20 units)`.
- Saves are versioned (currently v7, adding `journey` and `revision` on top of the v6 `pendingEncounter` and the v5 contracts, contract stats, `tradingProfit` and `activeEvents` migrations) and validated/migrated on load. The localStorage key stays at `sorstar.save.v2` on purpose: it names the save, not the schema, so a version bump never strands a browser's progress. Persistence goes through a `GameStore` interface: **PocketBase** when `VITE_PB_URL` is set, `LocalStorageGameStore` when it is not. There is deliberately no default, so an unconfigured production build saves to localStorage rather than pointing every player's browser at their own machine.

## Market terminal

The market shows as cards or as a sortable table (**Cards** / **Terminal**, remembered in `sorstar.marketview`; cards by default on a narrow screen). Each order shows its total, the cash and bays it leaves, and on a sale the profit, before it is placed. **Trend** draws the prices each market has had over the last 14 days; they are recorded as days pass (`priceHistory` in the save), and a new game starts with only today.

## Cash and cargo strip

The header shows cash and free bays on every screen, in flight too (`1,200 cr · 12 bays free`, or `Full · 0 free`). Press it for bays used, prepaid fuel, engine condition, what the cargo sells for and net worth.

## Hypergates

Part of the expansion, which is on unless a browser has chosen `?expansion=off`. Two routes also have a commercial gate, both ways: Nextera and Telos (150 cr), Straton Core and Aurelia Prime (100 cr), in each case plus 30 cr for every loaded bay. A crossing takes one game day and a few seconds on screen, burns no ship fuel, and is charged once, when you confirm. The booking screen sets it beside the highway: price, fuel, time, arrival day, cash left, deliveries and, with a Navigation Array, events and what your cargo should fetch. The highway still joins every pair of worlds, and with the expansion on it is the ordinary way to travel; the old instant jump is only for the switch off and for encounters already waiting in a save. The list and the tolls are in `src/services/gateService.ts`.

## Long-haul jobs

Part of the expansion. Ports with a road of 6 light years or more also offer up to two long-haul delivery jobs on the Contracts tab: a small load, days to spare, and a fee that adds 50 cr for each minute on the road. One at a time, and no hypergate takes the load. How the expansion's numbers were chosen: [docs/chill-balance.md](docs/chill-balance.md).

## Space highway pilot

Player guide, settings, switching it on or off and rolling back: [docs/space-highways.md](docs/space-highways.md).

Everything the expansion adds, the switch and how to roll back: [docs/chill-trader.md](docs/chill-trader.md).

Any trip between two worlds can be a real-time highway flight instead of a jump. It is on as part of the expansion. `?expansion=off` turns the expansion off, and the highway then follows its own switch:

- Open any page with `?highway=on` to switch it on, e.g. `http://localhost:5173/sorstar/?highway=on`. The choice is remembered in that browser (`sorstar.highway` in localStorage).
- `?highway=off` switches it off again. A flight already under way still finishes.

With it on, every route is marked **highway** in the Travel tab, and choosing one there or on the sector map shows the flight time, arrival day, fuel, any shortfall and what the arrival day does to your deliveries. Launching charges the fuel once and opens the flight instruments above the tabs. The autopilot flies and docks in one to ten minutes, depending on the distance (Eden to Ironreach is 90 seconds, Nextera to Telos ten minutes); the flight can be paused, and carries on through tab switches and reloads. With the switch off, every route jumps as before.

The 72 directed roads are built from one entry per world in `src/flight/network.ts`: the traffic it is known for and the name on its stops. A road's open stretch is a run of stages (busy, quiet, an interchange, a service stop, a patrol stretch, the destination coming into view), passed in reverse on the way back. Roads of three light years or more have one stop, near the middle.

On the open stretch the pilot can switch the autopilot off and fly: arrow keys or WASD, or the buttons under the picture. Left and right move one lane, once there is a gap; faster and brake work while held, and the speed reached is kept. The ship eases off behind slower traffic by itself. The approach, docking, a lost focus and a reload all hand it back to the autopilot. Engine upgrades raise acceleration and top speed (`ENGINE_UPGRADES`): a starter ship tops out at the 300 m/s limit, better ones can break it.

In flight the engine is synthesised in the browser and follows the ship: brighter and rising under acceleration, relaxed at cruise, hissing under braking, pulsing near the berth. It has its own saved **Engine volume** (`sorstar.engine`) under the flight controls, so it can be silenced while trade sounds stay on; the header mute silences both. Vehicles within 200 m are heard going by, three at most, placed to the side they are on. It stops on pause, when the page is hidden and on docking. `node scripts/verify-audio.mjs` renders it offline and measures peak level, clicks, repetition and balance; it needs a headless Chromium (set `CHROMIUM` if Playwright's is not installed) and is not part of `npm run verify`.

**Ship fuel** is prepaid by the unit and has nothing to do with the commodity named Fuel. A trip takes what is in the tank first and charges 1 cr for each unit still missing, all at departure; with an empty tank every bill is what it has always been. Units set aside for a flight burn with progress along the road, never with throttle or time, so a booked flight can always be finished. The tank holds 60 units, counting those still needed to dock. Contract fees and trade leads go on using the standard fuel cost, so a full tank moves neither.

**Engine condition** falls only when a pilot holds the ship well above cruise by hand for longer than a pass takes: 20 seconds of grace, won back by an equal rest, then up to 0.2 points a second. The autopilot never wears it. A worn engine builds speed beyond cruise more slowly, down to half as fast at 0%. Top speed, braking, docking and the autopilot are the same in any condition.

**Cargo papers** under the flight controls list the hold with what it cost, the fuel paid, the arrival day and the deliveries promised, and let you mark a port to look at next. Sale estimates appear only with a Navigation Array, as a range. Nothing can be traded or delivered until the ship docks.

Some flights pass a **Space Patrol**. It is named in the safety strip under the windscreen before it comes into range, with any signed camera beside it. The autopilot never speeds. Flying by hand, more than 5% over the limit in view of a patrol starts a three-second warning, and slowing down in time costs nothing. Otherwise the patrol takes the ship to the shoulder, says what it measured, fines 5 to 25 credits, and puts the ship back on the highway on autopilot. The fuel money for leaving the next port is never taken, so a pilot without spare credits gets a warning instead. An offence too close to the port to stop for is settled on docking. Each fine appears once in the log and once in the arrival report.

Near the middle of every road of three light years or more is a **service stop** with a fuel depot and a garage; on the Eden and Ironreach road it is Halfway Orbital. A strip under the controls says how far it is, what it has and what calling there adds to the flight. Press Stop here, by hand or on autopilot, and the ship takes the exit by itself; a stop not asked for simply goes by. At the berth the flight waits, through reloads too, for as long as the player likes. No days pass, no market opens, and leaving is free. The ship rejoins on autopilot when there is a gap. Stops are listed per pair of worlds in `STATION_PLANS`, in `src/flight/network.ts`.

Now and then a **radio call** comes in: a distress signal, a convoy's pallet, a drifting pod, a science probe or a navigation anomaly. Its cost and any possible lost day are shown first. A call left alone fades and costs nothing, and the ship never stops for one. Which calls a flight gets, and what comes of them, is fixed when it departs, so a reload changes neither. A lost day moves the arrival day.

A flight is seen from a truck cab: the road's number, name and destination along the top, the windscreen, a safety strip, the dashboard and the controls (`src/components/flight/cockpit/`). The windscreen is a 3D highway drawn with three.js, in `src/components/flight/highway/`. It is a separate file, fetched when a flight is shown and never while docked. The simple road view (`RoadView.tsx`) is shown while it gets ready, and takes over if it fails to load, WebGL is missing or the graphics context is lost. Either way the instruments, the controls and the flight itself carry on: the 3D view only reads where the ship is.

- **Camera** (under **More** on a phone) changes between **Cockpit**, **Chase** and **Simple** without touching the flight. The choice is remembered and always kept (`sorstar.view` and `sorstar.flightview` in localStorage). In 3D, drag, or focus the picture and use the arrow keys, to look around; **Reset view** faces front again. In port the view turns to the front by itself.
- **Less motion** stops the ship leaning and the dust rushing past. It follows the device's reduced-motion setting until it is pressed.
- **Big view** folds the dashboard to one line.

Until that choice is made, the game decides (`viewChoice.ts`). A browser with no graphics acceleration starts on the road view and never fetches the 3D one. If the 3D view runs under about 17 frames a second for several seconds it is drawn with fewer pixels, and if that is not enough, or could not be, the road view takes over for the rest of the browser session, with a note saying so. Hidden tabs, the first seconds and single stalls do not count.

Headless browsers usually draw in software, so they get the road view too. To test the 3D one there, open any page with `?view=3d`, or set `sorstar.view` to `3d` in localStorage; `?view=simple` picks the road view and `?view=auto` forgets the choice.

Each world is one file in `highway/worlds/`, holding its place in the sky, what drifts beside the road and its port. `look.ts` lists the space that must stay clear, and `npm run verify` flies every lane through all nine ports. `stages.ts` holds the scenery for the stretches of a long road.

Everything in the scene is placed by route distance through `roadPath.ts`. Other vehicles go in `HighwayScene.traffic`, positioned with `place`.

How wide the road is, which side things stand and how high it runs come from `route.road` through `roadShape.ts`, for both views. On a keep-left road (`?expansion=on`) `roadMarks.ts` paints the arrows, `roadWorks.ts` builds tunnel mouths, crossing roads, slip roads and signs, and `RoadPlan.tsx` draws the simple view. Ports and roadside scenery are still built once, for the first road, and `reshape.ts` mirrors and fits them to the lanes there. `scripts/verify-road-drawing.ts` takes the largest hull past all of it on all 72 directions.

On those roads every vehicle has a design and an owner (`src/flight/vehicles.ts`). About eight in ten are space trucks and one in ten a small space car, among them a single-seater. A journey keeps the fleet it set out with (`editionOf`): one saved before the second fleet meets only the designs and carriers of the first. `vehicleShapes.ts` builds each part to the size the flight model gives it, `modelFleet.ts` draws them all and drops distant detail first, and `vehiclePlan.ts` draws the same ones from above. Roadworks, breakdowns, incidents and queues come from `src/flight/conditions.ts`; `hazards.ts` decides what the boards, cones and warnings say for both views. `scripts/verify-traffic-drawing.ts` checks the sizes, that nobody in sight is left out at any setting, and that nothing stands in an open lane.

## Hangar

The **Ship** tab opens on the ship in its bay. Drag it, or use the arrow keys, to turn it; pinch, or press + and −, to zoom. **Cutaway** opens its sides to show the works and every bay of the hold, filled or empty. Pressing a part, on the ship or in the list under it, shows what is fitted, its condition and what it can do. **Preview next level** shows the next shape of that part without buying it.

- `src/components/hangar/hulls.ts` describes the ship as plain data: its size, side profile and the places things are fitted. The hangar, the side view and the ship in flight are all built from it, so an upgrade shows in all three. Shapes change once a level, which is ten upgrade steps.
- The 3D bay (`HangarView.tsx`, `hangarScene.ts`, `shipModel.ts`) is fetched when the Ship tab is opened. It stops drawing when it is out of sight, and with less motion it draws only when something changes.
- `SideView.tsx` draws the same ship from the side when 3D is missing, too slow or lost, and while the ship is under way.

## Planets from orbit

`src/components/planet/orbit/OrbitView.tsx` fills the box it is given with a world seen from orbit. It shows the CSS portrait until the 3D view is ready, and keeps it if that world has no 3D view, WebGL is missing, or anything fails. three.js is fetched only when a view is opened.

- `viewer.ts` runs one view at a time: it draws nothing while hidden, scrolled away, paused or in less motion, and a device that cannot keep up gets a coarser picture, then a still one. Closing it frees the graphics context.
- `orbitScene.ts` holds the camera, the sun and the stars. `noise.ts` and `globe.ts` have what worlds are made with.
- To add a world, write a file in `worlds/` with an `OrbitWorld` as its default export (the rules are in `world.ts`, and `worlds/test/` has a planet and a rock to copy) and list it by planet id in `worlds/index.ts`. Make everything through the `kit` it is given: the viewer frees that when the view closes. `scripts/verify-orbit.ts` checks that each world fits the picture, looks the same at the same moment and leaves nothing behind.

## PocketBase persistence

Production uses browser-local saves by default: progress stays in that browser and clearing site data loses it. PocketBase is an optional, separately configured service. When enabled, saves are stored on that server instead of the browser's localStorage. Each browser gets its own anonymous PocketBase account on first use, so every device keeps its own save. The pilot's generated credentials are kept in localStorage (never a real account password) so an expired session resumes the same pilot — and its save — instead of silently starting over. Use **Log in / Sign up** in the header (also available while playing) to bind that save to an email — a new account adopts the browser's current game, and signing in on another device pulls up your account's save.

A save in flight is part of the save: a jump interrupted by an encounter carries its type, the two planets, the days, and the fuel already spent, and nothing else — no strings, no functions. A v5 save loads docked at its planet rather than mid-jump, a save naming an encounter this build no longer has lands the ship instead of stranding it, and a flight whose dates could not have happened (more days flown than the flight is long, a departure in the future) is dropped.

A highway flight (`journey`, offered behind the pilot switch below) is part of the save from departure to docking. Fuel and the trip count are charged when it is booked; the days, the contracts and the planet change together when it docks, in the same write that removes the flight, so there is no half-settled state to reload into. The ship moves by the clock on the wall, so a reload, a hidden tab and a sleeping device all catch up the same way, on autopilot, as far as the next required stop or the dock. It is written at transitions and every ten seconds, not per frame. If the road is retuned between builds a saved flight keeps its share of it. A damaged flight loses at most its progress along the road; one with no usable destination leaves the ship at its origin.

`revision` counts writes. A store refuses to write over a save it did not last read or write itself, and the tab that was out of date loads the stored game instead. Nothing on the PocketBase side has to change for this.

Saves are also repaired on load. Cargo counts and cost-basis entries that are missing or non-finite are dropped, and the rest of the save is kept (a cost basis is an average, so its fraction is kept too) — a bad entry for one commodity costs you that commodity, not the game. A cost basis that went missing falls back to the local market price everywhere it is read (net worth, the hold table and the sale itself), so the three can never disagree about the same missing number, and a listing missing its previous price is repaired to "unchanged" rather than rendering `NaN%` beside a live price. Cumulative stats that are absent default to zero. Damage that cannot be repaired by a sane fallback (text that is not a save, an unknown planet, a missing ship, a non-numeric cumulative total) is reported as a load error instead of being guessed at, because silently defaulting your credits to zero would destroy a run with no explanation. Credits and day always take this stricter path. Trade quantities are validated the same way: only whole positive units are accepted.

In browser storage, a save that cannot be read is left exactly as it is and the start page says so. It is replaced only when the player confirms a new game, after its text has been copied to `sorstar.save.unreadable.<time>`; if the copy cannot be made, nothing is overwritten. When storage is full or blocked, a banner says that progress is not being saved until a save succeeds.

A registered account is **never** resumed from the stored pilot credentials. Those credentials belong to a different, older identity whose save record outlives registration, so authenticating with them would quietly load a stale game while reporting success. If an account's session cannot be restored, a temporary pilot is used and a banner prompts you to sign in again — your account's save is untouched and comes back on the next sign-in.

Setup:

```sh
npm run pb:install   # download the PocketBase binary (into pb/)
npm run pb:setup     # create the superuser + apply pb/pb_migrations
npm run pb:serve     # start the server on http://127.0.0.1:8090
```

Then in another terminal:

```sh
npm run dev
```

`.env.development` already sets `VITE_PB_URL=http://127.0.0.1:8090`, which switches the app to the PocketBase store. Copy `.env.example` for the server admin credentials (`PB_SUPERUSER_EMAIL` / `PB_SUPERUSER_PASSWORD`) and bind address (`PB_HTTP`). `npm run pb:serve` applies the superuser and migrations on the way up, so setup is a server-side step — `npm run build` is a pure frontend build and does not need the PocketBase binary, which keeps a fresh clone and any static-hosting CI working.

**`.env.production` sets no `VITE_PB_URL` at all.** It is comments only. This is deliberate:

- `vite build` inlines the value into the bundle, so any default becomes the permanent production value for every player.
- `127.0.0.1` resolves in the *player's* browser, not on your server. A localhost default would send every player's save requests to their own machine, where there is nothing listening — the game would look configured and silently store saves locally instead.
- Failing closed to localStorage is honest. A save server that is not there is better than one that cannot be reached.

To use PocketBase in production, supply the URL at build time:

```sh
VITE_PB_URL=https://pb.example.com npm run build
```

or put it in an untracked `.env.production.local`, which Vite merges over `.env.production` (and `.gitignore` already covers). With `VITE_PB_URL` unset the app uses `LocalStorageGameStore`: saves live in that one browser and clearing site data loses them.

Schema changes are committed as JS migrations in `pb/pb_migrations` and are applied automatically on `serve`. The admin dashboard lives at `http://127.0.0.1:8090/_/`.

## Tech & architecture

- Vite + React 18 + TypeScript + Tailwind CSS.
- **Persistence is isolated behind a service interface** (`GameStore` in `src/services/gameStore.ts`). Two implementations exist: `PocketBaseGameStore` when `VITE_PB_URL` is set at build time, and `LocalStorageGameStore` otherwise. No PocketBase URL is assumed, so a production build without configuration stores saves locally.
- Optional WebAudio sound effects (buy/sell/travel/upgrade/wins) with a header mute toggle.

## Deployment

Production URL: https://jdwd40.com/sorstar. GitHub is the source of truth. Pushes to `main` run `.github/workflows/deploy.yml`: Node 22, `npm ci`, lint, typecheck, game verification, deployment/service-worker/live-verifier safety tests, `npm run build`, and `npm run verify:build`, then automatic restricted rsync deployment. Manual `workflow_dispatch` runs deploy only from `main`. Runs share one concurrency group and do not cancel a deployment in progress.

The controller has configured encrypted secrets `DEPLOY_SSH_KEY` and `DEPLOY_KNOWN_HOSTS` (pinned `[jdwd40.com]:4020` host keys) and variables `DEPLOY_HOST=jdwd40.com`, `DEPLOY_PORT=4020`, `DEPLOY_USER=jd`. The dedicated key is forced to `restrict,command="/usr/bin/rrsync -wo /var/www/jdwd40.com/html/sorstar"`. Its remote `/` is exactly `/var/www/jdwd40.com/html/sorstar`; the destination cannot be configured. The verified first backup is **outside the web root**, at `/home/jd/deployment-backups/sorstar/before-cicd-20261001T140952Z.tar.gz` on `app-vps`. No Nginx, backend, or database changes are needed.

CI captures portfolio, coins, and dc titles/checksums before rsync, then compares them afterward. It also compares the deployed entrypoint and every build file by SHA-256, checks both `/sorstar` and `/sorstar/`, and checks direct refresh of `/sorstar/game` (including its trailing-slash form). A missing asset served as status-200 fallback HTML fails verification. The old `/sorstar/sw.js` is replaced by a retirement worker: it unregisters only that exact scope, refreshes only Sorstar windows, and deletes only caches whose nonempty contents are entirely same-origin `/sorstar/` URLs. Mixed/empty caches and browser saves remain intact.

Troubleshoot with `gh run list --repo jdwd40/sorstar --workflow deploy.yml`, then `gh run view RUN_ID --repo jdwd40/sorstar --log-failed`. Check exact variables, nonempty secrets, pinned host keys, and public SSH reachability on port 4020. A verification failure after rsync does not roll back files automatically; inspect the failed URL or neighbour checksum before retrying. Delayed rsync updates reduce partial-file exposure but do not make the whole directory switch atomic.

For an emergency/manual deployment, trigger the same checks and secret-backed deployment from `main`:

```sh
gh workflow run deploy.yml --ref main --repo jdwd40/sorstar
```

To retry the failed jobs of an existing run:

```sh
gh run rerun RUN_ID --failed --repo jdwd40/sorstar
```

The deployment private key exists only in the encrypted GitHub secret; it cannot be retrieved from GitHub. A low-level deployment from a reviewed checkout, after the same checks and build, requires a **separately approved dedicated restricted identity** and controller-provided pinned hosts file (both nonempty regular files, mode 600). **Never substitute an ordinary shell identity**: the script's fixed remote `/` is safe only with the Sorstar-only forced rrsync root.

```sh
DEPLOY_HOST=jdwd40.com DEPLOY_PORT=4020 DEPLOY_USER=jd \
  DEPLOY_IDENTITY_FILE=/absolute/path/to/sorstar-restricted-identity \
  DEPLOY_KNOWN_HOSTS_FILE=/absolute/path/to/pinned-known-hosts \
  node scripts/deploy-sorstar.mjs dist
```

For a low-level manual run, first capture neighbours with `node scripts/verify-live.mjs snapshot node_modules/.tmp/sorstar-neighbours.json` and afterward run `node scripts/verify-live.mjs verify node_modules/.tmp/sorstar-neighbours.json`. The project scratch directory `node_modules/.tmp` is created by the prerequisite typecheck/build. Production builds leave `VITE_PB_URL` unset and retain localStorage persistence; optional PocketBase setup is separate and must not repurpose existing services.

The page title is preserved as `Sorstar - Space Trading Command Center`, matching the existing homepage CI assertion. This keeps that check compatible without changing the unrelated homepage repository.

## Scripts

| Command | Action |
| --- | --- |
| `npm run dev` | Start the Vite dev server |
| `npm run build` | Type-check + production build (frontend only, no PocketBase binary needed) |
| `npm run lint` | ESLint |
| `npm run preview` | Preview the production build |
| `npm run pb:install` | Download the PocketBase server binary |
| `npm run pb:setup` | Create superuser + apply migrations |
| `npm run pb:serve` | Run the PocketBase server |
| `npm run typecheck` | TypeScript across app, build config, and the verification script |
| `npm run verify` | Run the headless game-logic sanity checks (`scripts/verify-game.ts`). `npm run verify -- --long` tries every route and more traffic for the stop rules |
| `npm run test:deploy` | Check deployment guards, scoped service-worker retirement, and live verification with mocks |
| `npm run verify:build` | Validate nonempty build files and `/sorstar/` asset paths |
