/**
 * The permanent name and route number of each of the 36 roads, keyed by its two
 * planet ids in alphabetical order, so a road reads the same in both directions.
 * Every entry is written out: a number never depends on where a world sits in a
 * list. For reading only. Nothing about a journey or a save depends on it.
 */
export interface Highway {
  code: string
  name: string
}

const road = (code: string, name: string): Highway => ({ code, name })

export const HIGHWAYS: Readonly<Record<string, Highway>> = {
  'aurelia|drax': road('H-01', 'Last Lantern'),
  'aurelia|eden': road('H-02', 'Harvest Crown'),
  'aurelia|ironreach': road('H-03', 'Gold Ring Road'),
  'aurelia|korbant': road('H-04', 'Bullion Haul'),
  'aurelia|nextera': road('H-05', 'Violet Array'),
  'aurelia|straton': road('H-06', 'Gilded Mile'),
  'eden|ironreach': road('H-07', 'Amber Run'),
  'aurelia|telos': road('H-08', 'Pearl Passage'),
  'aurelia|vorgon': road('H-09', 'Ember Crown'),
  'drax|eden': road('H-10', 'Seed Trail'),
  'drax|ironreach': road('H-11', 'Dust Elevator'),
  'drax|korbant': road('H-12', 'Red Canyon Trace'),
  'drax|nextera': road('H-13', 'Beacon Line'),
  'drax|straton': road('H-14', 'Night Mail'),
  'drax|telos': road('H-15', 'Saltwind Track'),
  'drax|vorgon': road('H-16', 'Cinder Frontier'),
  'eden|korbant': road('H-17', 'Plough and Pick'),
  'eden|nextera': road('H-18', 'Greenlight Way'),
  'eden|straton': road('H-19', 'Breadline'),
  'eden|telos': road('H-20', 'Cold Store Route'),
  'eden|vorgon': road('H-21', 'Tanker Orchard'),
  'ironreach|korbant': road('H-22', 'Ore Belt'),
  'ironreach|nextera': road('H-23', 'Alloy Express'),
  'ironreach|straton': road('H-24', 'Girder Road'),
  'ironreach|telos': road('H-25', 'Towline Reach'),
  'ironreach|vorgon': road('H-26', 'Smelter Drag'),
  'korbant|nextera': road('H-27', 'Core Sample Way'),
  'korbant|straton': road('H-28', 'Rust Stairway'),
  'korbant|telos': road('H-29', 'Copper Tide'),
  'korbant|vorgon': road('H-30', 'Slag Line'),
  'nextera|straton': road('H-31', 'Signal Parade'),
  'nextera|telos': road('H-32', 'Bluewater Array'),
  'nextera|vorgon': road('H-33', 'Flare Watch'),
  'straton|telos': road('H-34', 'Market Current'),
  'straton|vorgon': road('H-35', 'Lamp Oil Road'),
  'telos|vorgon': road('H-36', 'Steam Coast'),
}

/** A road the table does not know yet. */
const UNLISTED: Highway = road('H-00', 'Uncharted Road')

export const highwayFor = (a: string, b: string): Highway => HIGHWAYS[[a, b].sort().join('|')] ?? UNLISTED
