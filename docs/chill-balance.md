# Balance under the expansion's rules

Figures for [#183](https://github.com/jdwd40/sorstar/issues/183), which carries on [#58](https://github.com/jdwd40/sorstar/issues/58). **Everything here is simulated. Nobody has playtested it.** `npm run verify` runs a short version (`scripts/verify-trade.ts`); `npx tsx scripts/trade-tables.ts` prints the tables below (about two minutes).

The first part is trading as a trucker, measured on 30 December. Everything under "Before the trucker update" was measured before prices changed and has **not** been measured again.

## In short

| Question | Simulated answer |
| --- | --- |
| Does every world make and want something? | Yes: one or two goods made (75% of the usual price or less) and two or three wanted (150% or more) at each, shown on the market and the planet screen. Every good is made somewhere. |
| Can one short hop be run for ever? | It sinks. The best two light year hop in a full double pays 4,950 cr the first time there and back and about 1,900 a round trip over the next four; in a 40 bay trailer 2,250 and then about 1,200. News can lift it again for a while. |
| Do long trips pay from the goods alone? | With a good load, yes. The best road of 8 light years or more earns 0.59 of the best hop of 3 or less a minute in a 40 bay truck (1,083 against 1,830 cr) and 0.71 in a full double (2,775 against 3,929). In the starter truck 0.46 (158 against 344): 12 bays of the dear goods cost more than a new trader has. |
| Does one road tower over the rest? | No. The best road is 2.2 to 2.9 times the road in the middle, in every truck. Before, Nextera to Ironreach and its like were 10 to 16 times. |
| Is there news to act on? | An event is announced 3 days before it starts and runs 6 to 12 days; the longest road is 9. About one every three days, 16 kinds, at most 5 known at once. Every trader sees what is coming under News at the top of the travel screen; what is already running elsewhere still needs the Navigation Array. |
| How fast is a career? | First upgrade after one run. A trader who saves for it has the long trailer at 28 flying minutes and the Kite at 36; one who buys steps first, at 37 and 48. Worth 100,000 cr at a median 89 minutes (81 to 95) and 92 (78 to 103). The simulated trader sees the price on arrival, so a player will be slower. |

## Tuning (30 December)

- **Prices by distance.** A good is cheap where it is made and dearer the further a world is from its nearest maker: a little over the first light years, then steeply (`PLANETS` in `src/data/gameData.ts`; the table is below). Makers: food and water Eden and Telos; fuel Vorgon and Korbant; metals Korbant, Ironreach and Vorgon; electronics Nextera and Straton; medicine Nextera; luxury Aurelia; crystals Drax-7, which made nothing before.
- **Deeper markets.** `BASE_STOCK`: food and water 320 (were 200 and 220), fuel and metals 260 (160, 140), electronics 280 (110), medicine 260 (100), luxury 220 (70), crystals 200 (45). A world's own stock is that divided by the root of its price share, not by the share itself. A save from before is brought to the same depth when it loads, each stock keeping its share.
- **Slower recovery.** `STOCK_RECOVERY` 10% of the way back each day (was 20%). `STOCK_PRICE_SWING` stays 60%.
- **News.** `EVENT_NOTICE_DAYS` 3, `EVENT_MIN_DAYS` 6 and `EVENT_MAX_DAYS` 12 (were 3 and 8, with no notice), `EVENT_SPAWN_CHANCE_PERCENT` 40 (25), `MAX_ACTIVE_EVENTS` 5 (3). Shortages are +45% to +60% and gluts -30% to -35% (were +35% to +45% and -20% to -25%). Six new kinds: refinery surplus, chip shortage, medicine surplus, luxury slump, crystal rush, water glut.
- **Gate toll** 75 cr for each loaded bay (was 30), on top of 150 or 100 cr. With goods dearer far from their makers, a load of medicine through the Telos gate cleared 55 cr a bay in seconds, and a career with gates reached 40,000 cr in 25 minutes against 34 by road. At 75 it is 34 against 34: the gate is for crossing light.
- **Kept as they are:** base prices, upgrade step prices, cab and trailer prices, the 1,200 cr start, the daily price drift of 10%.

## Found, and not changed

1. **Crystals from Drax-7 are the richest load there is**: a full double of 200 pays 16,600 to 18,600 cr a trip to Nextera or Korbant. It is inside every limit above, but it is the one good a late trader will always want.
2. **Telos sells only food and water**, so the way back from the best medicine and electronics market is poor: Nextera and Telos there and back is 13,000 cr out and about 2,300 back.
3. **The simulated trader almost never takes a road of 6 light years or more** (1 to 3 legs in 53 to 68): it takes the best rate a minute each leg, and a fresh short hop is still better than a long road. Long roads pay at least half as well, which was the aim; they are not the best choice for a trader who only counts minutes.
4. **The starter truck's long roads are at 0.46**, just under half. It closes by the first few hold steps.

## Assumptions

- Real market prices and order impact, through the game's own buying, selling and day by day markets. Mixed loads: a twenty-fourth of the hold at a time, whichever good pays most for the next lot.
- Fuel is metered, bought to arrive, depot prices included. Time is the truck's own timetable, load included (#178): no traffic, stops or fines, and no time in port.
- Road tables take departure days 12, 16, 20, 24, 28, 32 and 36 and give the day in the middle. News is running as in the game, so a figure can be a few percent one way or the other.
- A career takes the best rate a second each leg and sees the price on arrival, so it does better than a player. It buys the next trailer or cab when it can pay and keep 2,500 cr, and upgrade steps while twice the price is in hand.

### What each world makes and wants

| World | Makes | Wants | Food | Water | Fuel | Metals | Electronics | Medicine | Luxury Goods | Rare Crystals |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Eden Prime | food, water | luxury, metals | 0.55 | 0.55 | 1.35 | 1.50 | 1.30 | 1.20 | 1.50 | 1.05 |
| Korbant Reach | metals, fuel | crystals, food, water | 1.65 | 1.65 | 0.60 | 0.55 | 1.00 | 1.35 | 1.10 | 1.65 |
| Nextera | electronics, medicine | luxury, crystals | 1.45 | 1.45 | 1.40 | 1.35 | 0.65 | 0.65 | 1.55 | 1.50 |
| Aurelia Prime | luxury | crystals, medicine | 1.45 | 1.45 | 1.25 | 1.35 | 1.20 | 1.50 | 0.70 | 1.50 |
| Vorgon Foundry | metals, fuel | medicine, electronics | 1.30 | 1.30 | 0.60 | 0.55 | 1.50 | 1.65 | 1.10 | 1.40 |
| Drax-7 | crystals | luxury, electronics, medicine | 1.40 | 1.40 | 1.50 | 1.50 | 1.50 | 1.50 | 1.60 | 0.75 |
| Ironreach Colony | metals | food, water | 1.50 | 1.50 | 1.35 | 0.55 | 1.00 | 1.10 | 1.20 | 1.35 |
| Straton Core | electronics | food, water, crystals | 1.55 | 1.55 | 1.20 | 1.25 | 0.65 | 1.10 | 1.20 | 1.50 |
| Telos | food, water | medicine, electronics, crystals | 0.55 | 0.55 | 1.20 | 1.25 | 1.85 | 2.00 | 1.20 | 1.50 |

### Starter: Hopper and box trailer, 12 bays, 1,200 cr

Best road 344 cr a minute, the road in the middle 159, so 2.2 times. Best of 8 light years and more against best of 3 and less: 0.46.

| Roads | Count | Best a minute | Middle a minute |
| --- | ---: | ---: | ---: |
| 3 ly and less | 18 | 344 | 217 |
| 4 to 7 ly | 48 | 303 | 140 |
| 8 ly and more | 6 | 158 | 103 |

| Road | ly | Minutes | Profit | A minute | Load |
| --- | ---: | ---: | ---: | ---: | --- |
| Drax-7 to Eden Prime | 3 | 1.5 | 516 | 344 | 6 crystals |
| Aurelia Prime to Vorgon Foundry | 3 | 1.5 | 462 | 308 | 10 luxury, 2 water |
| Eden Prime to Ironreach Colony | 3 | 1.5 | 458 | 305 | 4 crystals, 8 food |
| Aurelia Prime to Eden Prime | 5 | 3.5 | 1061 | 303 | 11 luxury, 1 fuel |
| Aurelia Prime to Ironreach Colony | 4 | 2.5 | 745 | 298 | 11 luxury, 1 fuel |
| Drax-7 to Korbant Reach | 8 | 8.0 | 1264 | 158 | 6 crystals, 1 water |
| Nextera to Telos | 9 | 10.0 | 1056 | 106 | 12 medicine |
| Straton Core to Telos | 8 | 8.0 | 820 | 103 | 12 electronics |

### Mid: Hopper at engine step 10, box trailer at hold step 25, 15,000 cr

Best road 1830 cr a minute, the road in the middle 628, so 2.9 times. Best of 8 light years and more against best of 3 and less: 0.59.

| Roads | Count | Best a minute | Middle a minute |
| --- | ---: | ---: | ---: |
| 3 ly and less | 18 | 1830 | 887 |
| 4 to 7 ly | 48 | 1595 | 525 |
| 8 ly and more | 6 | 1083 | 344 |

| Road | ly | Minutes | Profit | A minute | Load |
| --- | ---: | ---: | ---: | ---: | --- |
| Drax-7 to Eden Prime | 3 | 1.5 | 2665 | 1830 | 40 crystals |
| Eden Prime to Nextera | 4 | 2.4 | 3849 | 1595 | 40 crystals |
| Drax-7 to Nextera | 6 | 4.8 | 7308 | 1522 | 40 crystals |
| Ironreach Colony to Straton Core | 2 | 1.0 | 1405 | 1422 | 18 crystals, 22 metals |
| Drax-7 to Ironreach Colony | 5 | 3.4 | 4658 | 1383 | 40 crystals |
| Drax-7 to Korbant Reach | 8 | 7.7 | 8306 | 1083 | 40 crystals |
| Nextera to Telos | 9 | 9.6 | 3450 | 360 | 26 medicine, 14 electronics |
| Straton Core to Telos | 8 | 7.7 | 2639 | 344 | 40 electronics |

### Late: Meridian and double at step 50, 80,000 cr

Best road 3937 cr a minute, the road in the middle 1656, so 2.4 times. Best of 8 light years and more against best of 3 and less: 0.71.

| Roads | Count | Best a minute | Middle a minute |
| --- | ---: | ---: | ---: |
| 3 ly and less | 18 | 3929 | 2460 |
| 4 to 7 ly | 48 | 3937 | 1642 |
| 8 ly and more | 6 | 2775 | 1319 |

| Road | ly | Minutes | Profit | A minute | Load |
| --- | ---: | ---: | ---: | ---: | --- |
| Drax-7 to Nextera | 6 | 4.2 | 16632 | 3937 | 200 crystals |
| Ironreach Colony to Straton Core | 2 | 0.9 | 3591 | 3929 | 24 crystals, 176 metals |
| Ironreach Colony to Eden Prime | 3 | 1.3 | 4566 | 3439 | 32 luxury, 152 metals, 16 electronics |
| Vorgon Foundry to Telos | 2 | 0.9 | 2994 | 3276 | 32 electronics, 136 metals, 32 fuel |
| Korbant Reach to Straton Core | 2 | 0.9 | 2817 | 3082 | 136 metals, 56 fuel, 8 luxury |
| Drax-7 to Korbant Reach | 8 | 6.7 | 18615 | 2775 | 200 crystals |
| Nextera to Telos | 9 | 8.4 | 13193 | 1578 | 136 medicine, 64 electronics |
| Straton Core to Telos | 8 | 6.7 | 8844 | 1319 | 152 electronics, 48 medicine |

### The same hop again and again, there and back (cr a round trip)

| Truck | Road | Round trips 1 to 8 |
| --- | --- | --- |
| Mid | Ironreach Colony and Straton Core (2 ly) | 2251, 1367, 1077, 1447, 874, 1755, 1887, 2083 |
| Mid | Nextera and Telos (9 ly) | 4968, 4030, 3657, 3916, 3409, 4806, 4276, 3576 |
| Late | Ironreach Colony and Straton Core (2 ly) | 4950, 1879, 1018, 2341, 2166, 5038, 3697, 3707 |
| Late | Nextera and Telos (9 ly) | 16371, 13748, 12259, 12969, 11865, 13976, 13797, 12116 |

### Careers from a new game, flying minutes (starts on days 1, 6, 11, 16, 21; median)

| Trader | First upgrade | Long trailer | Kite | Double | To 100,000 cr | Worth at 10 / 20 / 30 / 45 / 60 / 90 min | Legs | Legs of 6 ly and more |
| --- | ---: | ---: | ---: | ---: | --- | --- | ---: | ---: |
| Saves for the trailer (steps under 350 cr only until it has one) | 1.5 | 28 | 36 | 58 | 89 (81 to 95) | 3862 / 10910 / 24133 / 42141 / 59139 / 100000 | 53 | 3 |
| Buys steps first (up to 560 cr each) | 1.5 | 37 | 48 | 76 | 92 (78 to 103) | 3862 / 7792 / 14908 / 35502 / 47910 / 96187 | 68 | 1 |

## Before the trucker update

Measured on 29 December and earlier, on the old prices and with the job board. **Not measured again.** Jobs and long-haul jobs are gone (#179); crashes, insurance and upkeep work as they did, but the money a pilot has when they happen is now different.

### Tuning then

- **Gate toll:** 150 cr (Nextera to Telos) or 100 cr (Straton Core to Aurelia Prime), plus 30 cr per loaded bay.
- **Long-haul jobs (new, expansion only):** roads of 6 ly and more; two offers at a port, one of them the farthest; a quarter of the hold; 6 days to spare; the goods at the port's usual price, plus fuel, plus 50 cr for each minute of the timetable. One at a time, and no hypergate takes the load. Fees of jobs already accepted are never changed.
- **Kept as they are:** upgrade step prices, the 1,200 cr start, the 100,000 cr target.
- **To decide later:** the starting cash buys about nine steps before any trade. Nextera to Ironreach with electronics (481 cr a minute) is still far above everything else, as it was before. A full single-good load often loses on order impact from about step 25, so the top hold steps are poor value unless goods are mixed.


### Changed on 29 December (#145)

The operator approved three changes found by these runs. Each has its figures before and after.

#### 1. A premium that falls due in flight is taken in port, not on the way

- **Before.** A premium fell due on a game day, and game days pass in flight, when the money is cargo. The trader who buys Beacon once and loads all it can lost the cover in 5 of 5 starts: at the first renewal in 3, the second in 1 and the third in 1 (days 31, 66, 101, 46 and 51 for starts on days 1, 6, 11, 16 and 21). The first read "145 cr was due and could not be paid". At the next dock the trader was worth 4,950 to 19,341 cr. It was covered at the first crash in 5 of 5 starts, at the second in 1 and at the third in none. A pilot who held back three premiums kept Aegis in 5 of 5 starts and Beacon in 4 of 5.
- **The rule now.** Nothing is asked for while days pass in flight. On docking the premium is taken if free money covers it and still leaves the fare out of port. If not, the pilot is told once, the cover holds in port, and the premium is taken out of the next sale or delivery that covers it. Still unpaid when the ship leaves, by road or by gate, the policy lapses and says so. Every period that fell due is asked for, so waiting in port earns no free cover, and cancelling with a premium owed pays it first. Nothing is borrowed.
- **After.** The same trader kept the cover in 5 of 5 starts and was covered at all three crashes in 5 of 5. The pilot who holds premiums back kept Beacon in 5 of 5 as well. No cover ended in any career.
- **What it costs.** The second crash now takes a median 927 cr of net worth from the trader with all cash in the hold, against 2,376 cr before; the third 2,882 against 4,119. The career's minutes to 100,000 cr moved from 74 (60 to 122) to 98 (74 to 122): inside the 20 minutes these tables can be read to, and this career now pays its premiums all the way.

### Found, and not changed

Nothing below was tuned. Each is a figure that looks wrong, with what it would take to put right.

1. **Cover lapsed at a renewal for a trader whose cash was in the hold. Changed in #145, see "Changed on 29 December".**
2. **Engine steps do not pay for themselves on fuel.** Steps 0 to 10 cost 600 cr and save 6 cr on the three-minute round trip: 100 trips, five hours of flying. Steps 40 to 50 cost 17,000 cr and save 2 cr a trip. On the 20-minute round trip the first ten steps take 29 trips. What an engine buys is speed by hand (300 to 360 m/s top speed) and pull under load, which these tables do not price. The whole engine ladder is 31,200 cr of the 73,400 cr of steps. Options: cheaper engine steps, dearer fuel, or a faster autopilot cruise with a better engine.
3. **The first hold purchase is 132 cr, not about 100.** Steps 1 and 6 add no bay, so the yard sells each with the next. One bay for 132 cr takes 8.8 round trips to earn back; the next costs 71 cr and takes 2.6.
4. **Company work costs game days and no flying time.** That is how it is built. It means a debt changes nothing a player can feel in minutes: 18 deliveries to clear 3,790 cr are 18 presses.
5. **A long haul without its job earns between a tenth and a third of a short hop a minute** (about 45 against 158 to 526), and with the job less than half of the poorest short hop (63 to 70 against 158). A player who wants the ten-minute drive pays for it in income. Whether that is right is a question for playtesting.

### Assumptions

- Real market prices and order impact. Departure days 1 to 30, a new trader, one good a leg, full hold.
- Fuel is metered, bought to arrive, depot prices included. Manual flying is fuel times the pace squared and time divided by the pace: no traffic, patrols or fines.
- Times are flying time on the timetable. Time spent trading is not counted.
- "Step 25" sets engine and hold to step 25 and adds 20,000 cr for stock.
- A career takes the best real profit a second each leg (it sees the arrival price, so it does better than a player), buys steps while 500 cr stays in hand, and ignores contracts.
- Careers by the clock start on departure days 1, 6, 11, 16 and 21 and the median is given. One start says little: a few credits change what the greedy trader buys and where it goes.
- A crash in a career is the game's own: a booked journey, a collision at 90 m/s into the back of a hauler half way along (0.56 on the game's scale), the tow, the bill, the claim and the debt, all from the services the game uses. What is left of the load is sold at the port the tow goes to.
- Round trips take the best single good each way, in the quantity that pays most, with cash never the limit.

### Crashes, insurance and upkeep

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

- These five are from day 1 only. The medians over five starting days are under "Careers by the clock".
- **Running costs do not decide a career.** A full engine service is 20 cr and a premium about one short run a month.
- **Do not read the minutes to better than about 20 minutes.** The simulated trader buys steps greedily, so a few credits change what it buys and when. That is why two careers with extra costs come out quicker.
- **A hard crash early on hurts.** Uninsured, 912 cr against a 1,200 cr start. What cannot be paid is owed, with remedies and company work to clear it.
- **Beacon stops being enough on a developed ship:** its 500 cr hull limit leaves 852 cr of a hard crash to the pilot.
- Wear is charged here as the worst case, a service from 0% after every leg.

### Not measured yet

Rush-hour traffic, service-stop shops, fuel rescue call-outs, fines, loan interest and ships for sale are in no career here. Nor are mixed loads, the other hulls, or what a better engine is worth to a pilot flying above 300 m/s or pulling a heavy load.

### For playtesters

Fly the first run (Eden to Ironreach with food and back with metals), then the long-haul job from Nextera to Telos, and say:

1. Where does the view start to repeat itself?
2. Did the next upgrade feel within reach?
3. Would you fly home, or stop at Telos? Why?
4. Did the long-haul fee feel worth ten minutes?
5. Did you overtake, and was the extra fuel noticeable?

### Careers by the clock

Net worth in cr, median of 5 starting days (hold step / engine step from day 1)

| Career | 20 min | 40 min | 60 min | 90 min | 120 min | 100,000 cr at, median (range) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| calm automatic | 9267 (24/13) | 23981 (34/24) | 40962 (41/31) | 90602 (50/41) | 140092 (50/50) | 96 min (83..129) |
| frequent manual, 300 m/s | 8071 (26/16) | 29034 (37/27) | 55210 (47/37) | 125448 (50/50) | 167055 (50/50) | 81 min (66..103) |
| manual, crashes, Beacon bought once, all cash in the hold | 7729 (25/15) | 30386 (41/31) | 55904 (50/48) | 86652 (50/50) | 132950 (50/50) | 98 min (74..122) |
| manual, crashes, Beacon, premium kept in hand | 7625 (23/13) | 19304 (34/24) | 52185 (48/38) | 86802 (50/50) | 134371 (50/50) | 96 min (80..119) |
| manual, crashes, Aegis, premium kept in hand | 7520 (24/14) | 27041 (38/28) | 58508 (50/41) | 114340 (50/50) | 156705 (50/50) | 83 min (77..92) |
| manual, crashes, no cover, trades on while owing | 6868 (26/15) | 17817 (35/25) | 37068 (43/33) | 76482 (50/46) | 123246 (50/50) | 103 min (69..119) |
| manual, crashes, no cover, company work until clear | 8106 (26/16) | 25992 (39/29) | 55583 (49/39) | 92466 (50/50) | 161037 (50/50) | 98 min (93..100) |

- **Every career keeps growing well past 20 minutes**, and the median of each reaches 100,000 cr in 81 to 103 flying minutes.
- **Do not rank the careers by their minutes.** The ranges overlap, and a tow or a company delivery passes game days in which the markets recover, so a career with crashes can come out ahead. Read what a crash costs from the next table.

#### What each crash did, median of the starting days

| Career | Crash | Bill cr | of it cargo | Cover in force | Cover paid | Pilot paid | Owed | Net worth lost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| manual, crashes, Beacon bought once, all cash in the hold | 1 | 996 | 20 | 5 of 5 | 916 | 80 | 0 | 63 |
| manual, crashes, Beacon bought once, all cash in the hold | 2 | 1996 | 96 | 5 of 5 | 1103 | 505 | 320 | 927 |
| manual, crashes, Beacon bought once, all cash in the hold | 3 | 4177 | 136 | 5 of 5 | 1143 | 1598 | 0 | 2882 |
| manual, crashes, Beacon, premium kept in hand | 1 | 982 | 32 | 5 of 5 | 902 | 80 | 0 | 59 |
| manual, crashes, Beacon, premium kept in hand | 2 | 1564 | 75 | 5 of 5 | 1082 | 476 | 0 | 529 |
| manual, crashes, Beacon, premium kept in hand | 3 | 3803 | 136 | 5 of 5 | 1143 | 1598 | 0 | 2857 |
| manual, crashes, Aegis, premium kept in hand | 1 | 955 | 24 | 5 of 5 | 925 | 30 | 0 | 14 |
| manual, crashes, Aegis, premium kept in hand | 2 | 2491 | 667 | 5 of 5 | 2461 | 30 | 0 | 142 |
| manual, crashes, Aegis, premium kept in hand | 3 | 4255 | 111 | 5 of 5 | 2668 | 1594 | 0 | 1618 |
| manual, crashes, no cover, trades on while owing | 1 | 1007 | 20 | 0 of 5 | 0 | 35 | 867 | 980 |
| manual, crashes, no cover, trades on while owing | 2 | 1624 | 79 | 0 of 5 | 0 | 697 | 806 | 1669 |
| manual, crashes, no cover, trades on while owing | 3 | 2874 | 113 | 0 of 5 | 0 | 1558 | 1191 | 3033 |
| manual, crashes, no cover, company work until clear | 1 | 1007 | 20 | 0 of 5 | 0 | 35 | 867 | 980 |
| manual, crashes, no cover, company work until clear | 2 | 2268 | 282 | 0 of 5 | 0 | 47 | 1694 | 2358 |
| manual, crashes, no cover, company work until clear | 3 | 3912 | 116 | 0 of 5 | 0 | 88 | 3447 | 4222 |
| manual, crashes, no cover, company work until clear | company work | 31 deliveries | 292 game days | | | |  | no flying time |

- **Without cover the first crash is the one that hurts:** about 1,000 cr against a pilot worth 2,400 cr. Later bills are bigger, because repairs grow with what has been spent on the ship, and matter less.
- **Aegis takes nearly all of it** until the bill passes its limits at the third crash. Beacon's 500 cr hull limit leaves 480 to 1,600 cr to the pilot from the second crash on.
- **Cover is only cover while the premium can be paid.** Since #145 a premium that falls due in flight waits for the ship to dock and sell: see "Changed on 29 December".

Cover that ended: none, in any career or start. Before #145 the trader with all cash in the hold lost it in 5 of 5 starts and the pilot who kept premiums in hand in 1 of 5.

The uninsured pilot who works for the company, from day 1:

- leg 6 (minute 10): hard crash, bill 945 cr of which cargo 20; no cover in force, pilot paid 83, owed 842; net worth 2361 -> 1432
- worked 5 company deliveries over 46 game days to clear 842 cr, and left with 761 cr
- leg 40 (minute 38): hard crash, bill 2031 cr of which cargo 282; no cover in force, pilot paid 11, owed 1738; net worth 21035 -> 19042
- worked 8 company deliveries over 84 game days to clear 1738 cr, and left with 1154 cr
- leg 80 (minute 72): hard crash, bill 3912 cr of which cargo 108; no cover in force, pilot paid 14, owed 3790; net worth 68095 -> 63824
- worked 18 company deliveries over 162 game days to clear 3790 cr, and left with 2839 cr

### Steps, pace and distance

#### Engine steps by ten, on fuel alone at cruise

| Steps | Price cr | Fuel saved a trip, Eden and Ironreach (3 min) | Trips to pay | Fuel saved a trip, Nextera and Telos (20 min) | Trips to pay | Top speed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 to 10 | 600 | 6 | 100 | 21 | 29 | 300 to 310 |
| 10 to 20 | 1600 | 5 | 320 | 20 | 80 | 310 to 320 |
| 20 to 30 | 3800 | 5 | 760 | 21 | 181 | 320 to 330 |
| 30 to 40 | 8200 | 6 | 1367 | 21 | 390 | 330 to 345 |
| 40 to 50 | 17000 | 2 | 8500 | 10 | 1700 | 345 to 360 |

Hold steps, trips of the first run to pay for one: step 2, 8.8; steps 3 to 10, 2.6 to 4.9; 11 to 20, 4 to 15; 21 to 30, 9 to 26; 31 to 40, 21 to 59; 41 to 50, 45 to 68. The first run fills 100 bays for 2,103 cr a trip against 474 cr for 12: order impact halves what a bay earns there, and the top steps pay faster on richer routes.

#### Fast against efficient, there and back with the best load each way

| Round trip | Step | Cruise: min | profit | fuel cr | per min | 300 m/s: min | profit | fuel cr | per min |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Eden Prime and Ironreach Colony | 0 | 3.0 | 474.5 | 33 | 158 | 2.4 | 454.5 | 53 | 189 |
| Eden Prime and Ironreach Colony | 25 | 3.0 | 1214 | 19 | 405 | 2.4 | 1203 | 30 | 501 |
| Eden Prime and Ironreach Colony | 50 | 3.0 | 2127 | 9 | 709 | 2.4 | 2121 | 15 | 884 |
| Telos and Vorgon Foundry | 0 | 2.0 | 1051 | 25 | 526 | 1.6 | 1036 | 40 | 648 |
| Telos and Vorgon Foundry | 25 | 2.0 | 1638 | 15 | 819 | 1.6 | 1629 | 24 | 1018 |
| Telos and Vorgon Foundry | 50 | 2.0 | 2183 | 7 | 1092 | 1.6 | 2179 | 11 | 1362 |
| Nextera and Ironreach Colony | 0 | 3.0 | 1141.5 | 37 | 381 | 2.4 | 1119.5 | 59 | 466 |
| Nextera and Ironreach Colony | 25 | 3.0 | 2842 | 22 | 947 | 2.4 | 2829 | 35 | 1179 |
| Nextera and Ironreach Colony | 50 | 3.0 | 5364 | 10 | 1788 | 2.4 | 5357 | 17 | 2232 |
| Telos and Nextera | 0 | 20.0 | 892 | 125 | 45 | 16.0 | 821 | 196 | 51 |
| Telos and Nextera | 25 | 20.0 | 2627.5 | 74 | 131 | 16.0 | 2585.5 | 116 | 162 |
| Telos and Nextera | 50 | 20.0 | 5262.5 | 32 | 263 | 16.0 | 5243.5 | 51 | 328 |
| Nextera and Telos | 0 | 20.0 | 879.5 | 125 | 44 | 16.0 | 808.5 | 196 | 51 |
| Nextera and Telos | 25 | 20.0 | 2597.5 | 74 | 130 | 16.0 | 2555.5 | 116 | 160 |
| Nextera and Telos | 50 | 20.0 | 5223.5 | 32 | 261 | 16.0 | 5204.5 | 51 | 325 |

#### Short hop against long haul, there and back, a real minute of flying

| Round trip | Step | Min | Bays out / back | Days with a load back | Profit | Per min | With the long-haul job out: profit | per min | days offered |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Eden Prime and Ironreach Colony | 0 | 3.0 | 12 / 12 | 100% | 474.5 | 158 | - | - | 0 |
| Eden Prime and Ironreach Colony | 25 | 3.0 | 40 / 40 | 100% | 1214 | 405 | - | - | 0 |
| Telos and Vorgon Foundry | 0 | 2.0 | 10 / 12 | 100% | 1051 | 526 | - | - | 0 |
| Telos and Vorgon Foundry | 25 | 2.0 | 10 / 40 | 100% | 1638 | 819 | - | - | 0 |
| Nextera and Ironreach Colony | 0 | 3.0 | 12 / 12 | 100% | 1141.5 | 381 | - | - | 0 |
| Nextera and Ironreach Colony | 25 | 3.0 | 40 / 40 | 100% | 2842 | 947 | - | - | 0 |
| Telos and Nextera | 0 | 20.0 | 12 / 12 | 100% | 892 | 45 | 1409.5 | 70 | 30 of 30 |
| Telos and Nextera | 25 | 20.0 | 40 / 40 | 100% | 2627.5 | 131 | 3044.5 | 152 | 30 of 30 |
| Nextera and Telos | 0 | 20.0 | 12 / 12 | 100% | 879.5 | 44 | 1254 | 63 | 30 of 30 |
| Nextera and Telos | 25 | 20.0 | 40 / 40 | 100% | 2597.5 | 130 | 2742.5 | 137 | 30 of 30 |

### Full tables

#### today

| Run | Flight min | Profit per trip, median (range) | Per min | Fuel cr |
| --- | ---: | ---: | ---: | ---: |
| Eden -> Ironreach, food | 1.5 | 110.5 (75..135) | 73.7 | 18 |
| Eden -> Ironreach food, back with metals | 3.0 | 382.5 (308..448) | 127.5 | 36 |
| Telos -> Vorgon, food | 1.0 | 121 (100..156) | 121.0 | 12 |
| Telos -> Nextera, food | 10.0 | 95 (57..123) | 9.5 | 54 |
| Nextera -> Ironreach, electronics | 1.5 | 725 (610..858) | 483.3 | 18 |
| Nextera -> Telos, electronics | 10.0 | 801.5 (620..969) | 80.2 | 54 |

#### chill, starter ship, autopilot

| Run | Flight min | Profit per trip, median (range) | Per min | Fuel cr |
| --- | ---: | ---: | ---: | ---: |
| Eden -> Ironreach, food | 1.5 | 110.5 (75..135) | 73.7 | 18 |
| Eden -> Ironreach food, back with metals | 3.0 | 385.5 (311..451) | 128.5 | 33 |
| Telos -> Vorgon, food | 1.0 | 119 (98..154) | 119.0 | 14 |
| Telos -> Nextera, food | 10.0 | 89 (51..117) | 8.9 | 60 |
| Nextera -> Ironreach, electronics | 1.5 | 721 (606..854) | 480.7 | 22 |
| Nextera -> Telos, electronics | 10.0 | 790.5 (609..958) | 79.0 | 65 |

#### chill, starter ship, manual at 300 m/s

| Run | Flight min | Profit per trip, median (range) | Per min | Fuel cr |
| --- | ---: | ---: | ---: | ---: |
| Eden -> Ironreach, food | 1.2 | 99.5 (64..124) | 82.9 | 29 |
| Eden -> Ironreach food, back with metals | 2.4 | 365.5 (291..431) | 152.3 | 53 |
| Telos -> Vorgon, food | 0.8 | 111 (90..146) | 138.8 | 22 |
| Telos -> Nextera, food | 8.0 | 55 (17..83) | 6.9 | 94 |
| Nextera -> Ironreach, electronics | 1.2 | 708 (593..841) | 590.0 | 35 |
| Nextera -> Telos, electronics | 8.0 | 753.5 (572..921) | 94.2 | 102 |

#### chill, by gate where there is one

| Run | Flight min | Profit per trip, median (range) | Per min | Fuel cr |
| --- | ---: | ---: | ---: | ---: |
| Nextera -> Telos, electronics | 0.1 | 308 (148..465) | 3360.0 | 0 |

#### chill, step 25

| Run | Flight min | Profit per trip, median (range) | Per min | Fuel cr |
| --- | ---: | ---: | ---: | ---: |
| Eden -> Ironreach, food | 1.5 | 359.5 (252..431) | 239.7 | 11 |
| Eden -> Ironreach food, back with metals | 3.0 | 1164.5 (925..1359) | 388.2 | 19 |
| Telos -> Vorgon, food | 1.0 | 382 (322..485) | 382.0 | 8 |
| Telos -> Nextera, food | 10.0 | 406 (291..498) | 40.6 | 36 |
| Nextera -> Ironreach, electronics | 1.5 | 1887 (1566..2332) | 1258.0 | 14 |
| Nextera -> Telos, electronics | 10.0 | 2181 (1639..2716) | 218.1 | 39 |

#### Long-haul jobs, rest of the hold full

| Step | Legs | Min | Profit, median | Per min |
| ---: | ---: | ---: | ---: | ---: |
| 0 | 269 | 6.5 | 631 | 99.4 |
| 25 | 270 | 6.5 | 1052 | 182.8 |

#### The ten-minute route with its long-haul job, days 1 to 30

Offered on 30 of 30 days, median 1178 cr, 117.8 a minute.

#### Careers to 100,000 cr, flying minutes

| Career | Min | Legs | By gate |
| --- | ---: | ---: | ---: |
| calm autopilot | 129 | 111 | 0 |
| calm, gates open | 129 | 111 | 0 |
| manual at 300 m/s | 103 | 113 | 0 |

#### Every step, on the first run there and back (Eden and Ironreach, best load each way, cash no limit)

| Step | Hold step cr | Bays | Profit a trip | Trips to pay for the step | Engine step cr | Fuel per ly | Top speed | Fuel a trip cr |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 0 | 12 | 474.5 | - | 0 | 6.00 | 300 | 33 |
| 1 | 64 | 12 | 474.5 | with the next | 48 | 5.90 | 301 | 33 |
| 2 | 68 | 13 | 489.5 | 8.8 | 51 | 5.80 | 302 | 32 |
| 3 | 71 | 14 | 516.5 | 2.6 | 53 | 5.70 | 303 | 32 |
| 4 | 74 | 15 | 542 | 2.9 | 56 | 5.60 | 304 | 31 |
| 5 | 79 | 16 | 567.5 | 3.1 | 59 | 5.50 | 305 | 30 |
| 6 | 81 | 16 | 567.5 | with the next | 61 | 5.40 | 306 | 30 |
| 7 | 86 | 17 | 601.5 | 4.9 | 64 | 5.30 | 307 | 29 |
| 8 | 89 | 18 | 635 | 2.7 | 67 | 5.20 | 308 | 29 |
| 9 | 92 | 19 | 666.5 | 2.9 | 69 | 5.10 | 309 | 28 |
| 10 | 96 | 20 | 699 | 3.0 | 72 | 5.00 | 310 | 27 |
| 11 | 176 | 21 | 730 | 5.7 | 128 | 4.90 | 311 | 27 |
| 12 | 186 | 22 | 762 | 5.8 | 135 | 4.80 | 312 | 27 |
| 13 | 195 | 23 | 793.5 | 6.2 | 142 | 4.70 | 313 | 27 |
| 14 | 206 | 24 | 823 | 7.0 | 150 | 4.60 | 314 | 26 |
| 15 | 215 | 26 | 875 | 4.1 | 156 | 4.50 | 315 | 25 |
| 16 | 225 | 27 | 894.5 | 11.5 | 164 | 4.40 | 316 | 25 |
| 17 | 234 | 28 | 914 | 12.0 | 170 | 4.30 | 317 | 24 |
| 18 | 245 | 29 | 930 | 15.3 | 178 | 4.20 | 318 | 24 |
| 19 | 254 | 30 | 953.5 | 10.8 | 185 | 4.10 | 319 | 23 |
| 20 | 264 | 32 | 1006.5 | 5.0 | 192 | 4.00 | 320 | 22 |
| 21 | 416 | 33 | 1032 | 16.3 | 304 | 3.90 | 321 | 22 |
| 22 | 439 | 35 | 1081 | 9.0 | 321 | 3.80 | 322 | 21 |
| 23 | 462 | 36 | 1105.5 | 18.9 | 338 | 3.70 | 323 | 21 |
| 24 | 486 | 38 | 1153 | 10.2 | 354 | 3.60 | 324 | 20 |
| 25 | 508 | 40 | 1200 | 10.8 | 372 | 3.50 | 325 | 19 |
| 26 | 532 | 41 | 1223.5 | 22.6 | 388 | 3.40 | 326 | 19 |
| 27 | 554 | 43 | 1268.5 | 12.3 | 406 | 3.30 | 327 | 18 |
| 28 | 578 | 44 | 1290.5 | 26.3 | 422 | 3.20 | 328 | 18 |
| 29 | 601 | 46 | 1333 | 14.1 | 439 | 3.10 | 329 | 18 |
| 30 | 624 | 48 | 1371.5 | 16.2 | 456 | 3.00 | 330 | 17 |
| 31 | 880 | 50 | 1396.5 | 35.2 | 656 | 2.90 | 332 | 17 |
| 32 | 929 | 52 | 1420.5 | 38.7 | 692 | 2.80 | 333 | 16 |
| 33 | 978 | 54 | 1456 | 27.5 | 729 | 2.70 | 335 | 16 |
| 34 | 1026 | 56 | 1491 | 29.3 | 766 | 2.60 | 336 | 15 |
| 35 | 1076 | 59 | 1542.5 | 20.9 | 801 | 2.50 | 338 | 14 |
| 36 | 1124 | 61 | 1575.5 | 34.1 | 839 | 2.40 | 339 | 14 |
| 37 | 1174 | 63 | 1610.5 | 33.5 | 874 | 2.30 | 341 | 13 |
| 38 | 1222 | 65 | 1640 | 41.4 | 911 | 2.20 | 342 | 13 |
| 39 | 1271 | 67 | 1661.5 | 59.1 | 948 | 2.10 | 344 | 12 |
| 40 | 1320 | 70 | 1697 | 37.2 | 984 | 2.00 | 345 | 11 |
| 41 | 1840 | 73 | 1725.5 | 64.6 | 1360 | 1.95 | 347 | 11 |
| 42 | 1942 | 76 | 1769 | 44.6 | 1436 | 1.90 | 348 | 11 |
| 43 | 2045 | 79 | 1813 | 46.5 | 1511 | 1.85 | 350 | 11 |
| 44 | 2146 | 82 | 1856.5 | 49.3 | 1586 | 1.80 | 351 | 10 |
| 45 | 2249 | 85 | 1898.5 | 53.5 | 1663 | 1.75 | 353 | 10 |
| 46 | 2351 | 88 | 1940.5 | 56.0 | 1737 | 1.70 | 354 | 10 |
| 47 | 2454 | 91 | 1981.5 | 59.9 | 1814 | 1.65 | 356 | 9 |
| 48 | 2555 | 94 | 2022 | 63.1 | 1889 | 1.60 | 357 | 9 |
| 49 | 2658 | 97 | 2062.5 | 65.6 | 1964 | 1.55 | 359 | 9 |
| 50 | 2760 | 100 | 2103 | 68.1 | 2040 | 1.50 | 360 | 9 |

Hold steps that add no bay: 2 of 50. Slowest to pay for itself on this run: step 50, 68 trips.
