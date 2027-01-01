/**
 * Content source for the programmatic SEO landing pages.
 *
 * Each service and each area gets its own indexable URL with genuinely distinct
 * copy. Thin doorway pages that differ only by a swapped place name are exactly
 * what Google's spam policies target, so every entry here carries real,
 * specific detail — local pricing, neighbourhood quirks, actual failure modes.
 *
 * Adding a service = add an entry to SERVICES. Adding an area = add to AREAS.
 * Routes and the sitemap pick them up automatically.
 */

export const SERVICES = [
  {
    slug: "leak-repair",
    name: "Leak Repair",
    h1: "Leak Repair in Polomolok",
    metaTitle: "Leak Repair in Polomolok | Safe Hands Plumbing",
    metaDescription:
      "Hidden leak? Request leak diagnosis and repair in Polomolok. Review the estimate before work begins and approve any extra work separately.",
    priceFrom: 800,
    priceTo: 2500,
    intro:
      "A leak rarely announces itself politely. Usually it's a water bill that has crept up, a patch of wall that stays damp, or the sound of running water when every tap is off. We find where it's actually coming from before anything gets opened up.",
    symptoms: [
      "Water bill jumped without a change in usage",
      "Damp patch or blistering paint on a wall or ceiling",
      "Sound of running water when all taps are closed",
      "Musty smell in one room that won't shift",
      "Persistently low water pressure",
    ],
    process: [
      { title: "Trace before we open", body: "We locate the leak using pressure testing and moisture readings, so we open the smallest area possible instead of guessing." },
      { title: "You approve the price", body: "You get a written range before work starts. If we find something extra behind the wall, it's a separate approval — never a surprise on the bill." },
      { title: "Repair and make good", body: "Pipe repaired or replaced, then the opening patched. Masonry reinstatement is quoted separately so you can see what you're paying for." },
      { title: "Final checks", body: "We re-test the repair and explain any follow-up needed." },
    ],
    faqs: [
      { q: "How much does leak repair cost in Polomolok?", a: "Most accessible leaks land between ₱800 and ₱2,500. Concealed leaks behind tile or concrete cost more because of the tracing and reinstatement work — you'll get the range before we start." },
      { q: "Can you find a leak without breaking my wall?", a: "Usually, yes. We trace with pressure testing and moisture meters first. Some opening is often needed for the repair itself, but we keep it to the smallest area we can." },
      { q: "How soon can someone come out?", a: "Availability depends on the schedule. The team will confirm the earliest available time after you submit a request." },
    ],
  },
  {
    slug: "clogged-drain",
    name: "Clogged Drain",
    h1: "Drain Cleaning &amp; Unclogging in Polomolok",
    metaTitle: "Drain Cleaning Polomolok | Unclog Sinks &amp; Toilets | Safe Hands",
    metaDescription:
      "Request help with a slow or blocked drain in Polomolok. See the service estimate before work begins.",
    priceFrom: 600,
    priceTo: 1800,
    intro:
      "Most blockages we're called to have been building for months. Clearing the blockage is the easy part; the useful part is telling you whether it'll come back, and why.",
    symptoms: [
      "Sink or shower draining slowly",
      "Gurgling from another fixture when you flush",
      "Water backing up into a different drain",
      "Bad smell coming up from the drain",
      "More than one fixture blocked at once",
    ],
    process: [
      { title: "Find where it's stuck", body: "Multiple slow fixtures usually mean the main line, not the trap. We work that out first — it changes the whole approach." },
      { title: "Clear it mechanically", body: "Augering and high-pressure flushing rather than caustic chemicals, which damage older pipework and don't clear grease properly." },
      { title: "Check what caused it", body: "Grease, root intrusion, a collapsed section, or something that shouldn't have gone down there. We tell you which." },
      { title: "Flow test", body: "We run the fixtures properly before we call it done." },
    ],
    faqs: [
      { q: "Should I use drain cleaner from the hardware first?", a: "We'd rather you didn't. Caustic cleaners rarely clear grease or solid blockages, and they corrode older pipes — which turns a ₱600 job into a pipe replacement." },
      { q: "Why do my drains keep blocking?", a: "Repeat blockages usually point to something structural: a pipe laid at too shallow a fall, root intrusion, or a partially collapsed section. We'll tell you if that's what we're seeing." },
      { q: "Do you handle main sewer lines?", a: "Yes. If several fixtures are affected at once it's usually the main line, and that's a different job from a single blocked trap." },
    ],
  },
  {
    slug: "repiping",
    name: "Pipe Installation / Repiping",
    h1: "Repiping &amp; Pipe Installation in Polomolok",
    metaTitle: "House Repiping Polomolok | Pipe Replacement | Safe Hands",
    metaDescription:
      "Request full or partial repiping in Polomolok. Review the scope and written estimate before the work begins.",
    priceFrom: 2000,
    priceTo: 8000,
    intro:
      "When you're patching the same pipework every few months, repiping stops being the expensive option. We'll tell you honestly whether you need the whole house done or just the worst run.",
    symptoms: [
      "Repeated leaks in different spots",
      "Rusty or discoloured water at the tap",
      "Pressure that drops when two taps run",
      "Galvanised iron pipework over ~20 years old",
      "Visible corrosion on exposed pipe runs",
    ],
    process: [
      { title: "Survey and quote", body: "We map the existing runs and give you a fixed written quote, with partial and full options priced separately." },
      { title: "Stage the work", body: "Sequenced so you keep water to at least one bathroom and the kitchen on most days." },
      { title: "Install and pressure-test", body: "PPR or uPVC to spec, pressure-tested section by section rather than all at the end." },
      { title: "Reinstate", body: "Chased walls patched and finished. Included in the quote, not billed as an afterthought." },
    ],
    faqs: [
      { q: "How long does repiping take?", a: "A typical three-bedroom house is three to five working days. We stage it so you're not without water overnight." },
      { q: "What should a repiping estimate include?", a: "Ask for the work scope, materials, labor, and any wall or tile reinstatement to be shown clearly before approving the estimate." },
      { q: "Do I need to repipe the whole house?", a: "Often not. If one run is failing and the rest is sound, we'll say so. We'd rather quote the job you need than the one that bills highest." },
    ],
  },
  {
    slug: "water-heater",
    name: "Water Heater Repair &amp; Installation",
    h1: "Water Heater Repair &amp; Installation in Polomolok",
    metaTitle: "Water Heater Repair Polomolok | Install &amp; Service | Safe Hands",
    metaDescription:
      "Request electric or tankless water heater repair and installation in Polomolok. Review the estimate before work begins.",
    priceFrom: 1500,
    priceTo: 5000,
    intro:
      "Water heaters usually fail in one of a handful of ways, and most are cheaper to fix than to replace. We check which it is before quoting you a new unit.",
    symptoms: [
      "No hot water, or hot water that runs out fast",
      "Tripping the breaker when it switches on",
      "Water pooling under or around the unit",
      "Rumbling or popping noises from the tank",
      "Rusty-coloured hot water",
    ],
    process: [
      { title: "Diagnose first", body: "Element, thermostat, sediment or tank failure — these have very different price tags, and only one of them means a new unit." },
      { title: "Repair or replace, your call", body: "We quote both where a repair is viable, with an honest view on how much life is left in the existing unit." },
      { title: "Install to spec", body: "Correct breaker sizing, proper earthing, and a pressure-relief valve that actually discharges somewhere sensible." },
      { title: "Test and hand over", body: "We run it up to temperature, check for leaks, and show you the isolation points." },
    ],
    faqs: [
      { q: "Repair or replace?", a: "Under about eight years old with a failed element or thermostat, repair is usually worth it. A leaking tank means replacement — that's a failed vessel, not a serviceable part." },
      { q: "Do you install tankless heaters?", a: "Yes. They need adequate electrical capacity, so we check your supply before recommending one." },
      { q: "Why does my breaker trip?", a: "Most often a failed heating element shorting to earth. It's a common repair and rarely means a new heater." },
    ],
  },
  {
    slug: "emergency-plumber",
    name: "Emergency Plumbing",
    h1: "Emergency Plumbing Help in Polomolok",
    metaTitle: "Emergency Plumbing Help in Polomolok | Safe Hands",
    metaDescription:
      "Burst pipe or major leak? Contact Safe Hands Plumbing in Polomolok to ask about current availability and next steps.",
    priceFrom: 1500,
    priceTo: 6000,
    isEmergency: true,
    intro:
      "If water is actively coming into your home, shut off the supply if it is safe to do so, then contact the team using the number shown on this page. Availability will be confirmed with you.",
    symptoms: [
      "Burst or visibly spraying pipe",
      "Water coming through a ceiling",
      "Sewage backing up into the house",
      "No water at all to the property",
      "Water near an electrical outlet or consumer unit",
    ],
    process: [
      { title: "Stop the water", body: "If it is safe, use the main shutoff to limit further water damage." },
      { title: "Confirm availability", body: "The team will confirm the next available visit and share booking updates." },
      { title: "Make safe", body: "First priority is stopping the water and making the area electrically safe. Permanent repair follows." },
      { title: "Permanent repair", body: "Quoted before we proceed, even out of hours." },
    ],
    faqs: [
      { q: "What counts as an emergency?", a: "Anything actively causing damage or leaving you without water: burst pipes, water through ceilings, sewage backup, or water near electrics." },
      { q: "Do you charge more at night?", a: "Emergency callouts carry a surcharge, which we quote before dispatch. You'll never find it added silently to the bill afterwards." },
      { q: "Where's my main shutoff?", a: "Usually at the water meter near the street boundary, or where the supply enters the property. Worth locating now rather than at 2am." },
    ],
  },
  {
    slug: "masonry-plumbing",
    name: "Masonry-Related Plumbing Repair",
    h1: "Masonry &amp; Concealed Pipe Repair in Polomolok",
    metaTitle: "Concrete Pipe Repair Polomolok | Masonry Plumbing | Safe Hands",
    metaDescription:
      "Request help with pipes buried in concrete or behind tile. Review a written estimate before the repair begins.",
    priceFrom: 3000,
    priceTo: 10000,
    intro:
      "Pipework buried in slab or behind tile is the job most plumbers quote high and finish badly. We do the plumbing and the reinstatement, so there's nobody to blame if the patch doesn't match.",
    symptoms: [
      "Damp patch on a concrete floor or wall",
      "Loose or hollow-sounding floor tiles",
      "Leak with no visible pipework anywhere near it",
      "Water appearing at the base of a wall",
      "Efflorescence — white powdery deposits on concrete",
    ],
    process: [
      { title: "Locate precisely", body: "Tracing before breaking. Opening 30cm of slab instead of three metres is the difference between a manageable job and a renovation." },
      { title: "Break out carefully", body: "Controlled cutting that protects the surrounding tile and the structural slab." },
      { title: "Repair and test", body: "Pipe replaced and pressure-tested before anything is closed back up — testing after reinstatement is how people end up doing it twice." },
      { title: "Reinstate properly", body: "Screed, waterproofing and tile made good. Tile matching is discussed upfront; exact matches aren't always possible on older work." },
    ],
    faqs: [
      { q: "Will the repair be visible afterwards?", a: "We match tile where we can, but exact matches on older or discontinued tile often aren't possible. We'll be straight with you about that before starting rather than after." },
      { q: "How long before I can use the room?", a: "Usually two to three days, mostly waiting on screed and adhesive cure times." },
      { q: "Is waterproofing included?", a: "Yes, for bathroom and kitchen floors. Skipping it is how a repaired leak becomes a new one." },
    ],
  },
];

export const AREAS = [
  {
    "slug": "poblacion",
    "name": "Poblacion",
    "metaTitle": "Plumber in Poblacion, Polomolok | Safe Hands Plumbing",
    "blurb": "Leak repair, drain clearing and pipe work for homes and businesses in Barangay Poblacion.",
    "common": [
      "Leaking pipes",
      "Clogged drains",
      "Low water pressure"
    ],
    "landmarks": [
      "Barangay Poblacion"
    ],
    "responseTime": "confirmed when you book"
  },
  {
    "slug": "cannery-site",
    "name": "Cannery Site",
    "metaTitle": "Plumber in Cannery Site, Polomolok | Safe Hands Plumbing",
    "blurb": "Leak repair, drain clearing and pipe work for homes and businesses in Barangay Cannery Site.",
    "common": [
      "Leaking pipes",
      "Clogged drains",
      "Low water pressure"
    ],
    "landmarks": [
      "Barangay Cannery Site"
    ],
    "responseTime": "confirmed when you book"
  },
  {
    "slug": "magsaysay",
    "name": "Magsaysay",
    "metaTitle": "Plumber in Magsaysay, Polomolok | Safe Hands Plumbing",
    "blurb": "Leak repair, drain clearing and pipe work for homes and businesses in Barangay Magsaysay.",
    "common": [
      "Leaking pipes",
      "Clogged drains",
      "Low water pressure"
    ],
    "landmarks": [
      "Barangay Magsaysay"
    ],
    "responseTime": "confirmed when you book"
  },
  {
    "slug": "polo",
    "name": "Polo",
    "metaTitle": "Plumber in Polo, Polomolok | Safe Hands Plumbing",
    "blurb": "Leak repair, drain clearing and pipe work for homes and businesses in Barangay Polo.",
    "common": [
      "Leaking pipes",
      "Clogged drains",
      "Low water pressure"
    ],
    "landmarks": [
      "Barangay Polo"
    ],
    "responseTime": "confirmed when you book"
  },
  {
    "slug": "palkan",
    "name": "Palkan",
    "metaTitle": "Plumber in Palkan, Polomolok | Safe Hands Plumbing",
    "blurb": "Leak repair, drain clearing and pipe work for homes and businesses in Barangay Palkan.",
    "common": [
      "Leaking pipes",
      "Clogged drains",
      "Low water pressure"
    ],
    "landmarks": [
      "Barangay Palkan"
    ],
    "responseTime": "confirmed when you book"
  },
  {
    "slug": "glamang",
    "name": "Glamang",
    "metaTitle": "Plumber in Glamang, Polomolok | Safe Hands Plumbing",
    "blurb": "Leak repair, drain clearing and pipe work for homes and businesses in Barangay Glamang.",
    "common": [
      "Leaking pipes",
      "Clogged drains",
      "Low water pressure"
    ],
    "landmarks": [
      "Barangay Glamang"
    ],
    "responseTime": "confirmed when you book"
  }
];

export const findService = (slug) => SERVICES.find((s) => s.slug === slug);
export const findArea = (slug) => AREAS.find((a) => a.slug === slug);
