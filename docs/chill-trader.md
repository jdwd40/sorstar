# Chill Trader: player guide and release notes

The expansion (issue #36) is **on by default**. This page says what it adds, how to turn it on and off, and what still needs checking.

## The switch

- The expansion is on by default. Open any page with `?expansion=off` to switch it off in that browser, and `?expansion=on` to switch it back on. It is remembered as `sorstar.expansion` in localStorage.
- On also switches the space highway on (see [space-highways.md](space-highways.md)), so `?highway=off` alone no longer turns the highway off. Use `?expansion=off`; a browser that also chose `?highway=on` keeps the highway until `?highway=off`.
- It decides what is offered from then on. A flight already booked finishes on the rules it was booked under, and a debt, claim or repair already in a save stays reachable with the switch off.
- Settings for views, sound and controls are listed in [space-highways.md](space-highways.md#settings).

## What is in it

The cash and cargo strip, the market's cards, terminal and trends, and the 3D hangar are on for everyone already. The rest comes with the switch.

| Feature | How to use it |
| --- | --- |
| Cash and free bays | In the header on every screen. Press it for the load, fuel, condition and net worth. |
| Market | **Cards** or **Terminal**; each order shows its total and what it leaves. **Trend** draws 14 days of prices. |
| Hangar | Ship tab. Turn and zoom the ship; open it to see inside. |
| Truck fuel | Metered and priced at each port. The booking screen offers enough, some spare or a full tank. Flying faster burns more. |
| Upgrades | Small steps for engine and trailer, bought on the Truck tab: fifty each on the Starhopper. The Kite's trailer and the Atlas's engine stop at 30. |
| Roads | Keep left, pass right, with lanes, levels, slips and tunnels. Traffic, rush hours and roadworks vary by trip. |
| Autopilot and helm | The autopilot keeps left. One arrow key takes the helm; it warns before taking it back when nothing is touched. |
| Service stops | Pumps, garages and shops on the longer roads, each with its own prices. A fuel stop planned at booking is made by itself. |
| Cameras and radar | A camera has a warning board 1,500 m before it. Radar has none, by design. One receipt per offence; the autopilot is never fined. More [below](#cameras-radar-and-patrols). |
| Collisions and recovery | A crash gets both trucks helped and you towed to port, with one itemised bill, less what insurance pays. The autopilot does not crash. More [below](#after-a-crash). |
| Running out of fuel | Warnings first, then a delivery, a tow or your own reserve. More [below](#running-out-of-fuel). |
| Insurance | Truck tab. Compare, confirm and cancel renewal. Flying uninsured is allowed. |
| Outfitting and ship sales | Ship tab: parts, shields, reserve tank, and two other ships with a shown trade-in. The Atlas has double the hold; the Kite is smaller and quicker, with 0.6 of it. |
| Hypergates | Nextera and Telos (150 cr), Straton Core and Aurelia Prime (100 cr), plus 30 cr a loaded bay. One day, a few seconds, no fuel. |
| Debt | If you owe money, the Truck tab lists ways to pay it, and half of each sale goes to it. If you cannot afford a small load and the fuel to sell it, a lender makes up the difference, at a painful rate. |

How the numbers were chosen: [chill-balance.md](chill-balance.md).

## The cab

A highway flight is seen from a truck cab: road name and destination along the top, the windscreen, a warning strip, the dashboard and the controls. It changes what you see, not how the truck drives, what a trip costs or what is saved.

### Choosing the view

- **Cockpit** (from the driver's seat) is the usual view. **Chase** follows the truck from behind. **Simple** draws the road flat, and takes over if 3D is not available or is too slow.
- Change view with the **Camera** button, or under **More** (on a phone, only there). The simple picture has its own **3D view** button.
- Also under **More**: **Reset view**, **Less motion**, **Big view** (the dashboard folds to one line), sound and volume.
- The choice is remembered in this browser.

### Warnings

The strip under the windscreen shows any patrol or signed camera, and one thing about the road ahead: a lane to move out of now first, then a fuel shortage, then other road works, then a change of speed limit. Radar is never announced.

### Driving

- The **Autopilot** switch, or any arrow button or arrow key, hands the truck to you. **Left** and **Right** change lane; **Brake** and **Faster** work while held. **Space** gives the truck back.
- Check your mirror before you pull out: a lane change goes at once, with or without a gap. Hold **B** or **Look back** to see straight behind. The rim of the mirror lights amber when someone is beside you. **More** has **Mirrors**, **Low detail** and **Text only**, which says what is behind in each lane, as the Simple view does.
- **Services** shows the next service stop and how far it is; stop there or cancel from it.
- **Pause** stops the flight. **More** has **Hold speed** and how long the autopilot waits before taking back an untouched ship.

### Road names

Each road has a permanent name and route number, the same in both directions: Eden Prime to Ironreach Colony is **H-07 · Amber Run**. It shows on the booking screen, at the top of the cab and on the junction boards. Gate transit is not a road and has none.

### The dashboard

| Reading | What it shows |
| --- | --- |
| Cargo | What is on the trailer and the bays used and free. Fuel carried as cargo is listed here: it is trade goods, not truck fuel. **+N more** opens the whole list. |
| Truck fuel | Units in the truck's tank and what they are good for. It warns when you are short or empty, and notes a planned fuel stop. |
| Speed | Your speed and the limit. It says when you are over, or when a lower limit is coming. |
| ETA to dock | Time left, with any delay ahead, and the day you are due. |
| Drive | Autopilot or manual, and what the truck is doing. |

A dry tank, a service visit or a collision puts its choices on the desk, with the readings on one line above them. The arrow buttons step aside for those, and while a patrol has you pulled over.

## What a trip meets on the road

From the update of 29 December (#158) there is more on the road and beside it. A flight already under way when the update arrives keeps the road it set out on: the save marks each journey with the edition of road it was booked on (`voyage.edition`: 3 from this update, 2 from the new truck designs of #157, none for the first), and traffic, events and scenes all ask that mark.

**Beside the road, costing nothing.** Scenes that shut no lane and take no time: a truck broken down on the hard shoulder with its hazards on and a warning triangle behind it, a recovery truck loading a casualty up its ramp, a crew at work on the road's edge under work lights with a weld going, and works on the other carriageway. One place for a scene every 7 km of open road, 85 in a hundred of them taken, at most 8 on a trip.

| Measured over all 72 roads, 60 trips each | Before | After |
|---|---|---|
| Trips that meet a lane shut | 19% | 49% |
| Most lanes-shut events on one trip | 2 | 3 |
| Scenes beside the road on a trip | 0 | 4.2 (5.2 where there is 15 km of open road or more) |

**In the way.** A trip now draws how many lanes-shut events it meets: none 30, one 42, two 20, three 8 in a hundred; a short road has no room for some of them, which is how 70 becomes 49. Each is roadworks (40 in a hundred), a breakdown (34), an incident (16) or a closure (10). Each has work lights, a crew in suits, tools and, at works, a weld, all inside the lanes that are shut. Every one is still warned 1,500 m ahead, leaves a lane open and clears by itself. None is on the last 3.2 km of open road before the port, so a truck that runs dry short of one still finds a shoulder beyond it, as the fuel warning says.

**Where nothing ever stands.** Neither a scene nor an event is within 2.6 km before or 2.4 km after an exit (4 km before, for an event), in a tunnel, on a ramp, under or on a crossing, beside a port, or within 500 m of a patrol or a camera. The hard shoulder is the player's first: a patrol does not pull a truck over anywhere its way off the road and back would cross a scene; and a scene is taken away the moment the truck leaves its lanes for the shoulder within 2.6 km short of it (a dry tank stops where the fuel warning said it would), or a collision shuts the road there.

**What it costs the autopilot.** Nothing more than before. 144 trips on the autopilot (every road twice) on each edition, all docked, nothing touched or forced aside:

| | Before | After |
|---|---|---|
| Mean time behind the timetable | 26.0 s | 23.6 s |
| Median | 21.9 s | 17.9 s |
| Worst | 93.2 s | 93.2 s |
| Later than the most the booking screen said | 0 of 144 | 0 of 144 |
| Sooner than the least it said | 2 of 144 | 5 of 144 |

The same 77 trips flown with their lanes-shut events and with none: the events cost 5.2 s less than nothing on average (from 34 s saved to 36 s lost). A shut slow lane sends the autopilot out past the hauler it was following. The booking screen's figures are worked out as before, so its least is now and then a little high. A delay never changes the day of arrival, so no delivery date moves.

**Port traffic.** On journeys of the new edition a vehicle bound for the port leaves the slow lane only if the apron will take it: nobody else on the way there and fewer than two berthed. Before, one that found the apron full ran on down the slip and through the berth: 30 of 128 trips had one (37 vehicles); now none in 128.

### Short roads (#166)

Before this, eighteen of the 72 roads never had a lane shut: the six of 8.6 km and all but one of the twelve of 15.8 km, Eden Prime to Ironreach Colony among them. The cause is room. An event keeps 4.0 km short of an exit and its first board stands 2.4 km past it, it ends 3.2 km before the end of the open road and its first board stands 300 m after the start. On 12.7 km of open road with an exit in the middle that leaves 560 m, on the port's side of the exit, and only a breakdown is that short; on 5.5 km it leaves nothing.

From the fourth edition of the road (`SHORT_EDITION`), on roads with less than 20 km of open road:

- A journey that draws events gets them half as often as on a long road (`SHORT_SHARE`), so that a trip of a minute or two meets a lane shut about one time in three.
- An event that finds no room at its drawn length is made shorter until it fits: roadworks and closed lanes down to 400 m, an incident to 300 m, a breakdown to 200 m. It may stand before the road gains a lane; never before it loses one.
- Every clearance is as it was: exits, stations, tunnels, ports, the 1,500 m of warning, a lane left open.
- A place for a scene is always used, a kind that does not fit there gives way to one that does, and works beside the other carriageway may stand from 1,000 m past an exit (beyond the station and its berth) to 300 m short of the end of the open road, and need not mind a patrol's lay-by or a camera, which are on the truck's side. Scenes on the truck's own shoulder keep every clearance they had.

| Roads | Trips with a lane shut, before | After | Scenes a trip, before | After |
| --- | --- | --- | --- | --- |
| 8.6 km (6) | 0% | 0% | 0 | 1.0 |
| 15.8 km (12) | 3% (one road at 31%) | 9% (three roads at 34%) | 1.6 | 2.0 |
| 30 km and longer (54) | 58 to 68% | the same | 3.2 to 6.8 | 3.3 to 6.8 |

Eden Prime to Ironreach Colony, Nextera to Ironreach Colony and Nextera to Straton Core now meet a lane shut on 34% of trips. Fifteen roads still never have one, because nowhere on them is safe:

- The six roads of 8.6 km: the exit's clearances alone (7.9 km) are longer than the open road.
- Nine of 15.8 km, where the one 560 m window has a tunnel in it or the road loses a lane just beyond it: Eden Prime to Drax-7 and back (one lane), Korbant Reach to Aurelia Prime and back, Aurelia Prime to Vorgon Foundry and back, Ironreach Colony to Eden Prime, Ironreach Colony to Nextera, Straton Core to Nextera.

## The truck's own cruise (#178)

What the autopilot holds on open road comes from the cab, its engine and what is behind it. It is
worked out once, when the trip is booked, and kept to the dock: in the save it is `journey.cruise`
and `voyage.cruise`, left out where it is the standard 240 m/s. A trip under way at the update, and
every trip on the old rules, has none and flies as before.

- **Cab and engine.** Each cab has a cruise new and with the engine at step 50 (`CABS` in
  `src/data/rigs.ts`): Hopper 240 to 270, Kite 258 to 288, Atlas 246 to 276, Meridian 264 to 290.
  The first ten engine steps give 37.5% of the gain. Never over the 300 limit.
- **Load.** Trailer and load over the cab's pull take up to 15% off, never below 200 m/s
  (`pulling`). A Hopper at step 20 with 300 t of metals goes from 259 to 232 m/s; a starter Hopper
  with a full double holds 210.
- **The same road.** `withCruise` changes only the clock: lanes, exits, stops and fuel are where
  they were, so a quicker truck gets there sooner on the same fuel. Nextera to Telos is quoted at
  600 s at 240 m/s, 558 s at 259 and 505 s at 288.
- **The booking screen** quotes the truck as it stands, load included. Its delay forecast is eased
  for a truck slower than 240 (it loses little behind haulers it cannot catch) and widened a little
  at the top for a quicker one.

A truck quicker than the standard one passes what is at least `KEEP_LEFT_PASS_MARGIN` = 40 m/s
below its cruise, then comes back left: bulk haulers (205 m/s) from 245, freighters (218) from 258,
liners (230) from 270. The starter cab passes nothing, as before. It starts no pass within
`NO_PASS_LOOK` = 2,500 m of a shut lane, a lost lane, a junction or a patrol's range (plus the
1,000 m at which a patrol is announced), within 5,000 m of a stop it has asked for, or with
anything under `QUEUE_SPEED` = 180 m/s ahead. Already out, it comes back at the first gap, and
within 150 m as a change the road demands.

Measured, 72 roads at each speed, autopilot alone: all dock, nothing is moved out of the way.

| Cruise | Late on the timetable, mean | Inside the quoted range |
|---|---|---|
| 210 m/s | 3.7 s | 67 of 72, one over by 4 s |
| 240 | 23.0 s | 69 of 72, none over |
| 258 | 20.5 s | 69 of 72, none over |
| 276 | 22.0 s | 69 of 72, none over |
| 290 | 22.2 s | 70 of 72, none over |

## Fast traffic from behind (#204)

From the fifth edition of the road (`FAST_EDITION`) small fast vehicles come up from behind: space bikes, sports cars, racers and express vans, at 325 to 350 m/s (`FAST_SPEED`), which is quicker than any cab on autopilot (290 at most) and than a pilot at the limit (300). A flight already under way keeps the traffic it set out with.

| Near | One group every | Worlds |
| --- | ---: | --- |
| a wealthy or busy world | 12 s | Aurelia Prime, Straton Core, Nextera |
| most worlds | 20 s | Eden Prime, Telos, Vorgon Foundry |
| a mining or frontier world | 45 s | Korbant Reach, Ironreach Colony, Drax-7 |

That is what is laid (`FAST_EVERY_S`, by `fastTrafficNear`): the spell between two groups runs from four tenths of it to four times, so there are quiet spells, and a group is one (six in ten), two or three. Not all of them are seen. One is let onto the road 1,500 m behind the truck only if the road stays at two open lanes or more, with nothing shut, no works or queue and no patrol check, until it has gone by and 1,200 m further (`roomToGoBy`). In 12 simulated flights on autopilot that left 56 of them, about one every one to two minutes on most roads and more near the busy worlds.

They keep to the passing lane. One held up for 1.2 seconds goes round by whichever lane is clear, either side, and does not pull back in front of what it went round until it is past. In those 12 flights 54 of 56 went by before the port; none was beside the truck for more than 2.1 s and none was held up behind it. Of 24 trips flown with and without them, 17 took the same time to the second and 5 more within 1%.

**Drivers behind the truck.** Until this edition whoever was behind braked at 150 m/s² the instant the truck was in its lane, so pulling out never mattered. Now, when a pilot who can collide pulls into a lane, the driver behind there takes one second to see it (`DRIVER_REACTION_S`) and then brakes at 40 m/s² and no harder (`DRIVER_BRAKING`): the figures `incident.ts` already called fair, so who is blamed and what happens agree. While it is doing so, and only if it was within 3.5 seconds of drawing level (`CUT_UP_WITHIN_S`), it is marked `cutUp`, which flashes its lights and sounds its horn; from further back it eases off or goes round and says nothing.

| Pulling out with a faster vehicle this far from drawing level | Crashes, simulated |
| ---: | --- |
| 1 and 1.5 s | 36 of 36, each held against the pilot |
| 1.75 s | 13 of 18 |
| 2 s | 2 of 18 |
| 2.25, 2.5, 3 and 4.1 s | 0 of 72; the least road left between them 26, 47, 84 and 160 m |

Six roads, a truck at its own cruise with nothing else about. Where the line falls depends on how fast the other is closing: a second to react, then closing speed over 40 m/s² to stop. On autopilot, and with crashes off, nothing here applies: traffic behind behaves as it did, and the autopilot does not pull out in front of anyone.

**Every road has some.** A quiet road's own few mostly fall where the road is too narrow for them. So unless a road has ten or more laid on wide road already (`FAST_PLENTY`), three more are laid where it is two lanes or wider (`FAST_AT_LEAST`), one of them within the first minute and a half of open road (`FAST_FIRST_BY_S`), and these are not given up when works or a queue are in the way: each drops 1,200 m back and tries again further on. In six trips each over six quiet roads that left two to ten on most trips, the first within about a minute. Two roads cannot have any for most of their length: Eden to Drax-7 is 16 km and one lane wide beyond the port, and Ironreach to Drax-7 is two lanes for 9 of its 45 km.

One that has spent 20 seconds in all going slower than it wants behind the truck (`FAST_GIVES_UP_S`), where the road is down to one lane or the truck sits in the passing lane beside slower traffic, gives up: it drops back 30 m/s slower and is not seen again on that trip.

**Braking after pulling out.** The room a driver behind needs is worked out from the two speeds at the moment of the move. A pilot who pulls out with room to spare and then slows by more than 8 m/s (`SLOWED`) has taken that room away, and the crash is held against the pilot (`cut-in-and-braked`), so braking in front of someone is not a free way to have them pay. If there was something slower in the truck's way to brake for, near enough that a careful pilot would be braking (two seconds and 40 m/s²), it is held against nobody.

Two things changed with it. `incident.ts` used to stop calling a crash a cut-in three seconds after the move; closing at 130 m/s a careful driver is still braking after four, so the window is now as long as that driver needs. And the contact watch now follows vehicles from 700 m off (it was 250), far enough back to have seen who pulled out in front of whom. The blind-spot lamp lights only for what is alongside or within 5 m of it (`BLIND_SPOT_M`); one coming up fast is for the mirror (#203).

## When things go wrong

These happen only when you fly by hand. The autopilot is never fined and does not crash or run dry on a booked trip.

### Cameras, radar and patrols

- Cameras, radar and patrols measure speed. A patrol can also stop you for passing too close, weaving through traffic or overtaking on the left.
- A camera or radar sends a receipt and you fly on. A patrol pulls you over.
- If paying would leave you without the fuel to leave port, you get a warning instead of a fine.

### After a crash

- The trip ends and the truck is towed to the nearer end of the road. If that is where you were going, you arrive on the day you were due.
- Help takes about 28 seconds to watch. **Skip** gives the same port, day and bill.
- The bill covers the tow, your repairs and, if you were at fault, the other side's costs and any fine still open. Insurance pays its share if you have it.
- Some cargo may be lost, fragile goods most of all. Shielding saves part of it. Its cost is shown but is not in what you pay.
- You keep the fare out of port. What you cannot pay becomes a debt, and the truck is repaired when it docks.

### Running out of fuel

- The flight screen warns you when only cruise speed will get you there, then names the last stop you can reach and its price. Nothing is bought until you approve it.
- With an empty tank you wait on the shoulder and choose one of three:
  - **Fuel brought to you:** always offered. 60 cr, plus fuel at one and a half times the port price.
  - **Tow to a depot:** only if there is one further on. 40 cr, plus 10 cr a light year and fuel at the depot's price.
  - **Your emergency reserve:** if one is fitted and not used up. It holds 8 units, which may not be enough to get there.
- The trip goes on and you still dock on the day you were due. What you cannot pay is billed at port.

## On for everyone

The expansion has been on by default since #82. The default is in `readSwitch`, in `src/utils/expansion.ts`: on unless the query or the stored value is `off`. A merge to `main` deploys, through the existing workflow.

## Rolling back

- **Prefer switching the default back off, or fixing forward.** Revert the default change by pull request. Flights, debts and claims in saves still finish.
- **Do not redeploy a build from before save version 8 if it can be avoided.** Saves stay under `sorstar.save.v2`; the version 8 fields are optional and an older build ignores most of them. Read "Rolling back a bad release" in [space-highways.md](space-highways.md#rolling-back-a-bad-release) first.
- **Do not go back past #80 (d3bba37) while the switch is in use.** A ship standing out of fuel sticks in an older build until a newer one opens the save.
- A tab already open keeps the old setting until it is reloaded.

## Needs a person or real hardware

None of these is covered by a script, and none is marked passed.

- The cab on real phones (upright and on their side), laptops and desktops: whether the road is big enough to drive by, signs can be read in time, and the dashboard reads at a glance.

- Touch on a real phone, Safari and Firefox, a screen reader.
- 30 fps on a mid-range phone and integrated graphics, 60 on desktop; frame times, draw calls and memory over many hangar visits and busy roads.
- A crash in the 3D view, and flying by hand on a slow phone: the flight now runs 100 steps a second at any frame rate.
- Engine sound, muted and blocked audio on a real device.
- A real-time run of a short and a ten-minute route: where the view repeats, whether the next upgrade feels in reach, whether players fly home.
- PocketBase saves, if accounts are used.
