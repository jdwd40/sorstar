# Planet facts

`planetOverview(game)` in `src/planets/overview.ts` gives the Living Planets screens what a docked trader can know about the port at `game.planetId`. It only reads: no save fields, no random draws, no other world's market. Authored text and trade patterns are in `src/planets/profiles.ts`; name, type, population and description come from `PLANET_MAP`.

## Fields

| Field | Meaning |
| --- | --- |
| `planetId`, `name`, `type`, `population`, `description` | From `PLANET_MAP`. An unknown ID gives `Unknown port` and nulls. |
| `lore` | `history`, `habitat`, `administration`, `living`, `landmarks`. **Null means the world has no overview**: keep the old dock and arrival report. |
| `day` | The game day the facts describe. |
| `exports`, `imports` | Commodity IDs. A structural pattern, not a promised margin. Empty without `lore`. |
| `listings` | One per good, in Market order: `commodityId`, `name`, `icon`, `price` (next single unit), `stock`, `direction` (`up`, `down`, `flat`), `eventScale` (1 = no event), `role` (`export`, `import`, null), `held`, `holdValue` (real proceeds of selling all held), `promised` (units of `held` owed to accepted contracts for any port), `spareValue` (real proceeds of selling the rest). |
| `holdValue` | Real proceeds of the whole hold here, promised goods included. |
| `spareValue` | Proceeds of the goods no contract is waiting for. Show this beside a delivery's reward, so one load is not offered twice. |
| `news` | Active local events, soonest to end first: `id`, `name`, `description`, `daysLeft` (1 on the last day), `moves` (`commodityId`, `name`, `multiplier`). |
| `quietMessage` | A line to show when `news` is empty, otherwise null. |
| `deliveries` | Accepted contracts for this port: `contractId`, `title`, `commodityId`, `name`, `quantity`, `held`, `ready`, `daysLeft` (0 = due today), `reward`. |

It describes `game.planetId` even during a flight, so call it for a docked ship.

## Example

A new game at Eden with 6 Food aboard (one listing shown of eight):

```json
{
  "planetId": "eden",
  "name": "Eden Prime",
  "type": "agricultural",
  "population": 4200000,
  "description": "A breadbasket world of lush farms. Grain and produce flow out to the whole sector.",
  "lore": { "history": "…", "habitat": "…", "administration": "A council of growers.", "living": "…", "landmarks": ["Spoked greenhouse wheel", "Relay satellite", "Produce carriers"] },
  "day": 1,
  "exports": ["food", "water"],
  "imports": ["electronics", "medicine"],
  "listings": [
    { "commodityId": "food", "name": "Food", "icon": "🌾", "price": 7, "stock": 462, "direction": "flat", "eventScale": 1, "role": "export", "held": 6, "holdValue": 42, "promised": 0, "spareValue": 42 }
  ],
  "holdValue": 42,
  "spareValue": 42,
  "news": [],
  "quietMessage": "A quiet day: nothing unusual is moving this market.",
  "deliveries": []
}
```

Ironreach Colony has the same shape with `"type": "mining"`, `"population": 680000`, `"exports": ["metals", "fuel"]` and `"imports": ["food", "water"]`. All nine worlds have a profile. Drax-7 has no exports, because nothing is cheaper there than usual. A port without a profile would have `"lore": null` and empty `exports` and `imports`; its listings, news and deliveries would still be filled in.
