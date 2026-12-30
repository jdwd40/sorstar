# Space highways

A trip can be flown in real time along a highway instead of made in one jump. This page covers what a player can do, the settings, and how to switch it on, switch it off and roll it back.

## In a flight

- **Travel.** With the highway on, routes are marked **highway** in the Travel tab. The booking screen shows flight time, arrival day, fuel, any shortfall and the effect on deliveries. Fuel is charged once, at launch. A trip takes one to ten minutes (Eden Prime to Ironreach Colony is 90 seconds).
- **Road names.** Each of the 36 roads has a permanent name and route number, the same in both directions: Eden Prime to Ironreach Colony is **H-07 · Amber Run**. It shows on the booking screen, at the top of the cab in flight and on the junction boards. Gate transit is not a road and has none.
- **Sit back.** The autopilot flies and docks by itself. Pause and resume whenever you like. A flight carries on through tab switches and reloads.
- **Fly.** On the open road, take control with the arrow keys, WASD or the buttons: left and right change lane, faster and brake work while held. Check your mirror before you pull out, and hold B to look straight behind. The approach, docking, losing focus and reloading hand control back to the autopilot.
- **Space Patrol.** Flying by hand more than 5% over the limit within sight of a patrol starts a three-second warning. Slow down in time and it costs nothing. Otherwise you are pulled over and fined 5 to 25 credits. The autopilot never speeds.
- **Safety strip.** Under the view, one fixed strip shows the patrol (**No patrol in sight**, **Patrol ahead**, **Patrol watching**) and any signed camera, with the next thing to act on beneath: a lane to move out of now, then a fuel shortage, then other road works, then a change of limit. A quiet strip is no promise that nobody is checking: hidden radar is never shown.
- **Service stop.** Roads of three light years or more have one, with a fuel depot and a garage. Press **Stop here** to call in. The flight waits at the berth as long as you like, no days pass, and leaving is free.
- **Truck.** Fuel can be bought in advance (a 60-unit tank). Holding the truck well above cruise by hand wears the engine after 20 seconds; the garage repairs it.
- **Radio calls and cargo papers.** Optional calls show their cost before you answer, and can be ignored for free. **Cargo papers** lists the load, the arrival day and your deliveries. Nothing can be traded until you dock.

## Settings

All are kept in the browser, not in the save.

| Setting | How to change it | Saved as |
| --- | --- | --- |
| Highway on or off | `?highway=on` or `?highway=off` on any page | `localStorage` `sorstar.highway` |
| Simple or 3D view | **Camera** button or **More** in flight | `localStorage` `sorstar.view` (`simple` or `3d`) |
| 3D proved too slow | Set by the game; cleared by `?view=auto` | `sessionStorage` `sorstar.view.slow` |
| Camera and less motion | **Camera** button or **More**: Cockpit / Chase / Simple; **More**: Less motion | `localStorage` `sorstar.flightview` |
| Big view (instruments folded) | **More**, **Big view** | `localStorage` `sorstar.flightdeck` |
| Sound | Header mute button | `localStorage` `sorstar.sound` |
| Engine volume | Slider under **More** | `localStorage` `sorstar.engine` |

Less motion follows the device's reduced-motion setting until it is pressed.

The 3D view covers every road. Each of the nine worlds has its own port, one file each in `src/components/flight/highway/worlds/`, and its own towers beside the road: what it builds is in `skylines.ts`, and where it stands in `towers.ts`. They are thickest near a port and rare on the open road, and none stands in front of the world ahead. Low detail draws fewer of them.

The road's surface is worked out for each pixel in `roadSurface.ts`: plates, joints, wear, lines, studs and the lamps thrown back off it. Ports, stations and bridges get their panels and seams the same way, in `plating.ts`. Neither adds a shape or a file to load, and low detail leaves out all but the lines.

The two worlds in the sky are pictures of the same models the planet view draws, taken by `worldPicture.ts` a few seconds into a flight, once the device has shown it keeps up. Until then, and on a device that does not, they are plain balls.

Until you choose a view, a browser without graphics acceleration starts on the simple view, and a 3D view running under about 17 frames a second is made smaller and then replaced by the simple view. A view you chose yourself is kept.

**For testing:** headless browsers usually draw in software, so they get the simple view. Open `?view=3d` to force 3D, `?view=simple` for the road view, or `?view=auto` to forget the choice.

## Turning it on or off

**For one browser:** open any page with `?highway=on` or `?highway=off`. The choice is remembered and beats the default.

**For everyone:** the expansion switch (`src/utils/expansion.ts`) is on by default and brings the highway with it; `?expansion=off` turns both off unless that browser also chose `?highway=on`. To turn the default off again, revert that change by pull request.

The switch is read once, when a page loads. A tab that is already open keeps what it had until it is reloaded.

### A flight already under way

The switch only decides how a **new** departure is offered. A flight in the save is shown, flown and docked whatever the switch says.

## Rolling back a bad release

**Prefer turning the default off, or fixing forward, over deploying an old build.** The new code stays in place, so flights in saves still finish.

If old code must go back, revert on `main` and let the normal deploy run. Re-running an old deploy workflow run would publish old code without `main` saying so.

An old build can load a newer save, so know what it does with one:

- **A build from before the highway** shows the truck docked at the port it left, with the flight's fuel already paid. It keeps the stored flight without showing it. If the newer build returns before the player travels, the flight resumes. If the player has jumped to another port in the meantime and is still away, the newer build drops the flight, and the fuel paid for it is not returned.
- **The same old build** rounds each cargo cost down to a whole number when it loads, so a later sale can report slightly more trading profit than was made.
- **An earlier highway build** keeps only the flight details it knows. Anything added later, such as a service visit or a patrol pull-over in progress, can be lost from that flight. Credits and cargo stay.

A rollback cannot restore a save that has already been rewritten. On the live site saves are in the player's browser (`sorstar.save.v2`).

## Still needs people or real hardware

Automated checks cannot settle these:

- Frame rate on a mid-range phone and an integrated-graphics laptop (aim: 30 fps) and on a desktop (aim: 60 fps), with device and frame times recorded.
- Memory and GPU use over repeated flights on real hardware.
- Listening on headphones and a phone speaker: the engine through acceleration, cruise, braking and approach, and passing trucks.
- Touch with real fingers, orientation changes, and sound blocked by a real phone's autoplay rules. Safari and iOS have not been run.
- Whether **Less motion** actually feels calmer.
- Watching the 90-second trip in each direction and the ten-minute Nextera Station to Telos Outpost run: are the two directions distinct, and where does a long trip lose interest?
- Whether a police stop feels fair, and whether players would choose a long trip again and why.
