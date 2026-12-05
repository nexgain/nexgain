// NexGain Entertainment & Leisure (System 5): THE one place to add or change
// venue types. Each venue type comes with:
//   - its preset sales types (how its income is split on the Sales tab and the
//     Home dashboard), most common first. Owners rename, add or delete them in
//     sign-up and later in Sales › Sales types.
//   - the roster areas suggested when rostering staff (Lanes, Bar, Arcade...).
//   - a few extra search words for the sign-up search box.
// Adding a venue type: add one entry to LEISURE_TYPES below. Nothing else needs changing.
import type { SymbolViewProps } from 'expo-symbols';

type IconName = SymbolViewProps['name'];

export type LeisureGroup = 'Games & Activities' | 'Active & Adventure' | 'Shows & Nightlife';

export const LEISURE_GROUPS: LeisureGroup[] = ['Games & Activities', 'Active & Adventure', 'Shows & Nightlife'];

export type LeisureType = {
  id: string;
  name: string;
  /** null = "Other – enter my own" (shown after the groups). */
  group: LeisureGroup | null;
  icon: IconName;
  /** Preset sales types, most common first. */
  salesTypes: string[];
  /** Roster areas / roles suggested when adding a shift. */
  areas: string[];
  /** Extra search words (the name is always searched). */
  keywords: string[];
  /** "Other – enter my own": the owner types their own venue type. */
  other?: boolean;
};

/** The business category saved for every leisure venue (businesses.industry_category). */
export const LEISURE_CATEGORY = 'Entertainment & Leisure';

const icon = (ios: string, android: string): IconName => ({ ios, android, web: android }) as IconName;

export const LEISURE_TYPES: LeisureType[] = [
  // ---------------------------------------------------------------- Games & Activities
  {
    id: 'bowling',
    name: 'Bowling alley',
    group: 'Games & Activities',
    icon: icon('figure.bowling', 'sports_baseball'),
    salesTypes: ['Lane hire', 'Shoe hire', 'Arcade cards & games', 'Food & drinks', 'Parties & groups', 'Merch'],
    areas: ['Lanes', 'Front desk', 'Bar', 'Kitchen', 'Arcade', 'Party host', 'Duty manager'],
    keywords: ['bowl', 'tenpin', 'ten pin', 'lanes'],
  },
  {
    id: 'driving-range',
    name: 'Golf driving range / Top Golf-style bays',
    group: 'Games & Activities',
    icon: icon('figure.golf', 'golf_course'),
    salesTypes: ['Bay hire', 'Ball buckets', 'Lessons', 'Food & drinks', 'Parties & corporate', 'Pro shop'],
    areas: ['Bays', 'Front desk', 'Bar', 'Kitchen', 'Pro shop', 'Coach', 'Duty manager'],
    keywords: ['golf', 'range', 'topgolf', 'bays', 'driving'],
  },
  {
    id: 'arcade',
    name: 'Arcade',
    group: 'Games & Activities',
    icon: icon('gamecontroller.fill', 'sports_esports'),
    salesTypes: ['Game cards & credits', 'Prize redemption', 'Food & drinks', 'Parties'],
    areas: ['Arcade', 'Prize counter', 'Front desk', 'Party host', 'Duty manager'],
    keywords: ['games', 'gaming', 'amusements', 'fun centre', 'timezone'],
  },
  {
    id: 'mini-golf',
    name: 'Mini golf',
    group: 'Games & Activities',
    icon: icon('flag.fill', 'golf_course'),
    salesTypes: ['Rounds', 'Food & drinks', 'Parties & groups', 'Merch'],
    areas: ['Front desk', 'Course', 'Bar', 'Party host', 'Duty manager'],
    keywords: ['putt putt', 'putt-putt', 'crazy golf', 'golf'],
  },
  {
    id: 'laser-tag',
    name: 'Laser tag',
    group: 'Games & Activities',
    icon: icon('scope', 'my_location'),
    salesTypes: ['Game sessions', 'Parties & groups', 'Food & drinks', 'Arcade'],
    areas: ['Arena', 'Front desk', 'Party host', 'Arcade', 'Duty manager'],
    keywords: ['laser', 'lazer', 'skirmish'],
  },
  {
    id: 'escape-room',
    name: 'Escape room',
    group: 'Games & Activities',
    icon: icon('key.fill', 'key'),
    salesTypes: ['Room games', 'Parties & groups', 'Corporate team building', 'Gift vouchers', 'Drinks & snacks'],
    areas: ['Game master', 'Front desk', 'Duty manager'],
    keywords: ['escape', 'puzzle', 'room'],
  },
  {
    id: 'golf-simulator',
    name: 'Golf simulator',
    group: 'Games & Activities',
    icon: icon('figure.golf', 'sports_golf'),
    salesTypes: ['Bay hire', 'Lessons', 'Memberships', 'Food & drinks', 'Parties & corporate'],
    areas: ['Bays', 'Front desk', 'Bar', 'Coach', 'Duty manager'],
    keywords: ['golf', 'simulator', 'indoor golf', 'sim'],
  },
  {
    id: 'karaoke',
    name: 'Karaoke rooms',
    group: 'Games & Activities',
    icon: icon('music.mic', 'mic'),
    salesTypes: ['Room hire', 'Drinks', 'Food', 'Parties & groups'],
    areas: ['Rooms', 'Front desk', 'Bar', 'Kitchen', 'Duty manager'],
    keywords: ['karaoke', 'singing', 'ktv'],
  },

  // ---------------------------------------------------------------- Active & Adventure
  {
    id: 'trampoline',
    name: 'Trampoline park',
    group: 'Active & Adventure',
    icon: icon('figure.jumprope', 'sports_gymnastics'),
    salesTypes: ['Jump passes', 'Grip socks', 'Parties', 'Food & drinks', 'Memberships'],
    areas: ['Court monitor', 'Front desk', 'Party host', 'Kiosk', 'Duty manager'],
    keywords: ['trampoline', 'jump', 'bounce'],
  },
  {
    id: 'go-karts',
    name: 'Go-karts',
    group: 'Active & Adventure',
    icon: icon('car.fill', 'sports_motorsports'),
    salesTypes: ['Race sessions', 'Group & corporate events', 'Parties', 'Food & drinks', 'Merch'],
    areas: ['Track marshal', 'Pit crew', 'Front desk', 'Party host', 'Duty manager'],
    keywords: ['karts', 'karting', 'go kart', 'racing'],
  },
  {
    id: 'climbing',
    name: 'Indoor climbing',
    group: 'Active & Adventure',
    icon: icon('figure.climbing', 'hiking'),
    salesTypes: ['Climbing passes', 'Memberships', 'Gear hire', 'Classes', 'Parties', 'Food & drinks'],
    areas: ['Floor supervisor', 'Front desk', 'Instructor', 'Party host', 'Duty manager'],
    keywords: ['climb', 'bouldering', 'rock wall'],
  },
  {
    id: 'ninja-park',
    name: 'Ninja / obstacle park',
    group: 'Active & Adventure',
    icon: icon('figure.run', 'directions_run'),
    salesTypes: ['Entry passes', 'Classes', 'Parties', 'Grip socks', 'Food & drinks'],
    areas: ['Course supervisor', 'Front desk', 'Instructor', 'Party host', 'Duty manager'],
    keywords: ['ninja', 'obstacle', 'parkour'],
  },
  {
    id: 'kids-play',
    name: 'Kids play centre',
    group: 'Active & Adventure',
    icon: icon('figure.and.child.holdinghands', 'child_care'),
    salesTypes: ['Play entry', 'Parties', 'Food & drinks', 'Memberships'],
    areas: ['Play supervisor', 'Front desk', 'Party host', 'Kitchen', 'Duty manager'],
    keywords: ['kids', 'play', 'playcentre', 'indoor play', 'children'],
  },
  {
    id: 'rink',
    name: 'Ice / roller rink',
    group: 'Active & Adventure',
    icon: icon('figure.skating', 'roller_skating'),
    salesTypes: ['Skate entry', 'Skate hire', 'Lessons', 'Parties', 'Food & drinks'],
    areas: ['Rink guard', 'Skate hire', 'Front desk', 'Instructor', 'Party host', 'Duty manager'],
    keywords: ['ice', 'roller', 'skate', 'skating', 'rink'],
  },
  {
    id: 'paintball',
    name: 'Paintball',
    group: 'Active & Adventure',
    icon: icon('scope', 'sports'),
    salesTypes: ['Game packages', 'Paint refills', 'Gear hire', 'Groups & parties', 'Food & drinks'],
    areas: ['Field marshal', 'Gear room', 'Front desk', 'Duty manager'],
    keywords: ['paintball', 'skirmish', 'gel blaster'],
  },
  {
    id: 'theme-park',
    name: 'Water / theme park',
    group: 'Active & Adventure',
    icon: icon('water.waves', 'pool'),
    salesTypes: ['Entry tickets', 'Season passes', 'Food & drinks', 'Locker & tube hire', 'Merch', 'Groups & parties'],
    areas: ['Rides', 'Lifeguard', 'Gate', 'Retail', 'Food & drinks', 'Duty manager'],
    keywords: ['water park', 'theme park', 'waterslides', 'rides', 'amusement'],
  },

  // ---------------------------------------------------------------- Shows & Nightlife
  {
    id: 'cinema',
    name: 'Cinema',
    group: 'Shows & Nightlife',
    icon: icon('film.fill', 'movie'),
    salesTypes: ['Movie tickets', 'Candy bar', 'Drinks', 'Private screenings', 'Gift cards'],
    areas: ['Box office', 'Candy bar', 'Usher', 'Projection', 'Duty manager'],
    keywords: ['movies', 'film', 'theatre', 'theater'],
  },
  {
    id: 'live-music',
    name: 'Live music venue / Nightclub',
    group: 'Shows & Nightlife',
    icon: icon('music.note', 'nightlife'),
    salesTypes: ['Door / tickets', 'Bar', 'Cloakroom', 'VIP & table bookings', 'Merch'],
    areas: ['Door', 'Bar', 'Security', 'Cloakroom', 'Sound & lighting', 'Duty manager'],
    keywords: ['club', 'nightclub', 'gig', 'live music', 'band', 'venue'],
  },
  {
    id: 'zoo',
    name: 'Zoo / Wildlife park',
    group: 'Shows & Nightlife',
    icon: icon('pawprint.fill', 'pets'),
    salesTypes: ['Entry tickets', 'Animal encounters', 'Annual passes', 'Food & drinks', 'Gift shop'],
    areas: ['Keeper', 'Gate', 'Guide', 'Gift shop', 'Food & drinks', 'Duty manager'],
    keywords: ['zoo', 'wildlife', 'sanctuary', 'aquarium', 'animals', 'farm'],
  },

  // ---------------------------------------------------------------- Other
  {
    id: 'other-leisure',
    name: 'Other – enter my own',
    group: null,
    icon: icon('sparkles', 'auto_awesome'),
    salesTypes: ['Entry & tickets', 'Activities', 'Food & drinks', 'Parties & groups', 'Merch'],
    areas: ['Front desk', 'Floor', 'Bar', 'Party host', 'Duty manager'],
    keywords: ['other'],
    other: true,
  },
];

/** Used for any venue (and saved businesses whose type isn't known). */
export const DEFAULT_AREAS = ['Front desk', 'Floor', 'Bar', 'Kitchen', 'Party host', 'Duty manager'];

export function findLeisureType(id: string | null | undefined) {
  return LEISURE_TYPES.find((t) => t.id === id) ?? null;
}

/** The type for a saved business (its industry is the venue type's name, or what they typed). */
export function leisureTypeForIndustry(industry: string | null | undefined) {
  const name = (industry ?? '').trim().toLowerCase();
  return LEISURE_TYPES.find((t) => !t.other && t.name.toLowerCase() === name) ?? null;
}

/** Venue types whose name or search words contain every typed word (any order). Empty search = all. */
export function searchLeisureTypes(query: string) {
  const words = query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (words.length === 0) return LEISURE_TYPES;
  return LEISURE_TYPES.filter((t) => {
    const text = [t.name, ...t.keywords, t.group ?? ''].join(' ').toLowerCase();
    return t.other || words.every((w) => text.includes(w));
  });
}

/** Sales types cleaned up: trimmed, no blanks, no repeats (ignoring case), at most 40. */
export function cleanSalesTypes(names: string[]) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const name = raw.trim().replace(/\s+/g, ' ').slice(0, 60);
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out.slice(0, 40);
}

/** Roles suggested to staff joining a leisure venue (employee sign-up and Add Employee). */
export const LEISURE_ROLES = [
  'Lane attendant',
  'Arcade attendant',
  'Bar staff',
  'Kitchen',
  'Party host',
  'Front desk',
  'Duty manager',
  'Instructor / Guide',
  'Cleaner',
];
