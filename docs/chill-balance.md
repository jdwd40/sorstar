# Balance under the expansion's rules

Figures for [#58](https://github.com/jdwd40/sorstar/issues/58). **Everything here is simulated. Nobody has playtested it.** `npm run verify` runs a short version of the checks; `npx tsx scripts/verify-balance.ts` prints the full tables (about a minute).

## In short

| Question | Simulated answer |
| --- | --- |
| Is a short run still worth it? | Yes: 74 to 128 cr a minute on the starter ship, unchanged from before the expansion within a few credits. |
| Is a ten-minute run worth sitting back for? | With its long-haul job, Nextera to Telos earns a median 118 cr a minute. Without one, 9 (food) to 79 (electronics). |
| Does the first run buy something? | Yes. The first hold step is 64 cr and the engine step 48 cr, and there is fuel left to go on. |
| Can a shortcut trivialise progression? | A flat gate toll did: it halved the time to 100,000 cr. With the toll per loaded bay a greedy career takes no gate at all. |
| Fast or efficient? | Flying at 300 m/s saves a fifth of the time and costs about 60% more fuel. It pays on a full valuable hold and loses on cheap food. |
| Is calm flying viable? | Yes: 129 flying minutes to 100,000 cr with no speeding, insurance or contracts; 103 for someone who overtakes all the way. |

## Tuning

- **Gate toll:** 150 cr (Nextera to Telos) or 100 cr (Straton Core to Aurelia Prime), plus 30 cr per loaded bay.
- **Long-haul jobs (new, expansion only):** roads of 6 ly and more; two offers at a port, one of them the farthest; a quarter of the hold; 6 days to spare; the goods at the port's usual price, plus fuel, plus 50 cr for each minute of the timetable. One at a time, and no hypergate takes the load. Fees of jobs already accepted are never changed.
- **Kept as they are:** upgrade step prices, the 1,200 cr start, the 100,000 cr target.
- **To decide later:** the starting cash buys about nine steps before any trade. Nextera to Ironreach with electronics (481 cr a minute) is still far above everything else, as it was before. A full single-good load often loses on order impact from about step 25, so the top hold steps are poor value unless goods are mixed.

## Assumptions

- Real market prices and order impact. Departure days 1 to 30, a new trader, one good a leg, full hold.
- Fuel is metered, bought to arrive, depot prices included. Manual flying is fuel times the pace squared and time divided by the pace: no traffic, patrols or fines.
- Times are flying time on the timetable. Time spent trading is not counted.
- "Step 25" sets engine and hold to step 25 and adds 20,000 cr for stock.
- A career takes the best real profit a second each leg (it sees the arrival price, so it does better than a player), buys steps while 500 cr stays in hand, and ignores contracts.

## Crashes, insurance and upkeep

`npx tsx scripts/running-costs.ts` prints these. The bills are for an at-fault collision towed 3 ly, cargo aside, with comprehensive cover. The autopilot never crashes.

| Ship | Cover | Premium, 30 days | Light crash, you pay | Hard crash, you pay |
| --- | --- | ---: | ---: | ---: |
| starter | none | 0 | 448 | 912 |
| starter | Beacon | 70 | 80 | 100 |
| starter | Aegis | 115 | 30 | 30 |
| step 25 | none | 0 | 768 | 1872 |
| step 25 | Beacon | 105 | 88 | 852 |
| step 25 | Aegis | 173 | 30 | 30 |

| Career to 100,000 cr | Flying min | Legs |
| --- | ---: | ---: |
| calm autopilot, no costs | 129 | 111 |
| calm, comprehensive cover kept up | 129 | 113 |
| manual at 300 m/s, no costs | 103 | 113 |
| manual, worn out and serviced every leg | 86 | 97 |
| manual, uninsured, a hard at-fault crash every 20 legs | 101 | 115 |

- **Running costs do not decide a career.** A full engine service is 20 cr and a premium about one short run a month.
- **Do not read the minutes to better than about 20 minutes.** The simulated trader buys steps greedily, so a few credits change what it buys and when. That is why two careers with extra costs come out quicker.
- **A hard crash early on hurts.** Uninsured, 912 cr against a 1,200 cr start. What cannot be paid is owed, with remedies and company work to clear it.
- **Beacon stops being enough on a developed ship:** its 500 cr hull limit leaves 852 cr of a hard crash to the pilot.
- Wear is charged here as the worst case, a service from 0% after every leg.

## Not measured yet

Rush-hour traffic, service-stop shops, fuel rescue call-outs, fines, loan interest and ships for sale are in no career here.

## For playtesters

Fly the first run (Eden to Ironreach with food and back with metals), then the long-haul job from Nextera to Telos, and say:

1. Where does the view start to repeat itself?
2. Did the next upgrade feel within reach?
3. Would you fly home, or stop at Telos? Why?
4. Did the long-haul fee feel worth ten minutes?
5. Did you overtake, and was the extra fuel noticeable?

## Full tables

### today

| Run | Flight min | Profit per trip, median (range) | Per min | Fuel cr |
| --- | ---: | ---: | ---: | ---: |
| Eden -> Ironreach, food | 1.5 | 110.5 (75..135) | 73.7 | 18 |
| Eden -> Ironreach food, back with metals | 3.0 | 382.5 (308..448) | 127.5 | 36 |
| Telos -> Vorgon, food | 1.0 | 121 (100..156) | 121.0 | 12 |
| Telos -> Nextera, food | 10.0 | 95 (57..123) | 9.5 | 54 |
| Nextera -> Ironreach, electronics | 1.5 | 725 (610..858) | 483.3 | 18 |
| Nextera -> Telos, electronics | 10.0 | 801.5 (620..969) | 80.2 | 54 |

### chill, starter ship, autopilot

| Run | Flight min | Profit per trip, median (range) | Per min | Fuel cr |
| --- | ---: | ---: | ---: | ---: |
| Eden -> Ironreach, food | 1.5 | 110.5 (75..135) | 73.7 | 18 |
| Eden -> Ironreach food, back with metals | 3.0 | 385.5 (311..451) | 128.5 | 33 |
| Telos -> Vorgon, food | 1.0 | 119 (98..154) | 119.0 | 14 |
| Telos -> Nextera, food | 10.0 | 89 (51..117) | 8.9 | 60 |
| Nextera -> Ironreach, electronics | 1.5 | 721 (606..854) | 480.7 | 22 |
| Nextera -> Telos, electronics | 10.0 | 790.5 (609..958) | 79.0 | 65 |

### chill, starter ship, manual at 300 m/s

| Run | Flight min | Profit per trip, median (range) | Per min | Fuel cr |
| --- | ---: | ---: | ---: | ---: |
| Eden -> Ironreach, food | 1.2 | 99.5 (64..124) | 82.9 | 29 |
| Eden -> Ironreach food, back with metals | 2.4 | 365.5 (291..431) | 152.3 | 53 |
| Telos -> Vorgon, food | 0.8 | 111 (90..146) | 138.8 | 22 |
| Telos -> Nextera, food | 8.0 | 55 (17..83) | 6.9 | 94 |
| Nextera -> Ironreach, electronics | 1.2 | 708 (593..841) | 590.0 | 35 |
| Nextera -> Telos, electronics | 8.0 | 753.5 (572..921) | 94.2 | 102 |

### chill, by gate where there is one

| Run | Flight min | Profit per trip, median (range) | Per min | Fuel cr |
| --- | ---: | ---: | ---: | ---: |
| Nextera -> Telos, electronics | 0.1 | 308 (148..465) | 3360.0 | 0 |

### chill, step 25

| Run | Flight min | Profit per trip, median (range) | Per min | Fuel cr |
| --- | ---: | ---: | ---: | ---: |
| Eden -> Ironreach, food | 1.5 | 359.5 (252..431) | 239.7 | 11 |
| Eden -> Ironreach food, back with metals | 3.0 | 1164.5 (925..1359) | 388.2 | 19 |
| Telos -> Vorgon, food | 1.0 | 382 (322..485) | 382.0 | 8 |
| Telos -> Nextera, food | 10.0 | 406 (291..498) | 40.6 | 36 |
| Nextera -> Ironreach, electronics | 1.5 | 1887 (1566..2332) | 1258.0 | 14 |
| Nextera -> Telos, electronics | 10.0 | 2181 (1639..2716) | 218.1 | 39 |

### Long-haul jobs, rest of the hold full

| Step | Legs | Min | Profit, median | Per min |
| ---: | ---: | ---: | ---: | ---: |
| 0 | 269 | 6.5 | 631 | 99.4 |
| 25 | 270 | 6.5 | 1052 | 182.8 |

### The ten-minute route with its long-haul job, days 1 to 30

Offered on 30 of 30 days, median 1178 cr, 117.8 a minute.

### Careers to 100,000 cr, flying minutes

| Career | Min | Legs | By gate |
| --- | ---: | ---: | ---: |
| calm autopilot | 129 | 111 | 0 |
| calm, gates open | 129 | 111 | 0 |
| manual at 300 m/s | 103 | 113 | 0 |

