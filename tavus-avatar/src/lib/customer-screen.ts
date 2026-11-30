/**
 * The customer's screen: what the customer sees beside Max while he explains the offer (the "screen
 * share"). Shared by the native engine (which panel to show when), the portal (the test panel's screen
 * and the Agent studio's editor) and the call app (its four-square menu).
 *
 * A dealership edits the wording in the portal (Agent studio → Customer's screen, stored in the agent
 * settings as `screen`); anything it leaves out falls back to DEFAULT_SCREEN. The factory-warranty panel
 * comes from the brand's own warranty (factory-warranty.ts) unless the dealership writes its own.
 *
 * The screen is approved content, shown, not spoken: Max's words are still checked only against the
 * talking points, facts and documents.
 */
import { factoryWarranty } from "./factory-warranty";

export type CardKey = "vsc" | "tire_wheel" | "maintenance" | "gap";
export const CARD_KEYS: CardKey[] = ["vsc", "tire_wheel", "maintenance", "gap"];
export const CARD_LABEL: Record<CardKey, string> = { vsc: "Bumper-to-bumper", tire_wheel: "Tire & wheel", maintenance: "Maintenance", gap: "GAP" };

export interface ScreenCard {
  key: CardKey;
  title: string;
  subtitle: string;
  bullets: string[];
}
export interface ScreenItem {
  label: string;
  value: string;
}
export interface ScreenPanel {
  title: string;
  items: ScreenItem[];
  note: string;
}
export interface CustomerScreen {
  cards: ScreenCard[];
  warranty: ScreenPanel;
  costs: ScreenPanel;
}
/**
 * One slide of the presentation. A dealership's slide list IS its presentation: the steps the customer
 * sees, what Max may put on screen, and the words that mean a slide is being talked about.
 */
export type SlideKind = "info" | "facts" | "product" | "price" | "summary";
export const SLIDE_KINDS: SlideKind[] = ["info", "facts", "product", "price", "summary"];
export const SLIDE_KIND_LABEL: Record<SlideKind, string> = {
  info: "Explainer (points)",
  facts: "Facts table (label and value rows)",
  product: "Product (part of the package)",
  price: "Price (shows when Max says the price)",
  summary: "Summary (shows when the customer says yes)",
};
export interface Slide {
  /** short id (lower-case letters, numbers, _), what Max names when he puts it on screen */
  id: string;
  kind: SlideKind;
  title: string;
  subtitle: string;
  bullets: string[];
  rows: ScreenItem[];
  note: string;
  /** words that mean Max or the customer is talking about this slide ("paint, scratches, sun damage") */
  topics: string[];
  /** product only: hidden until Max explains it, and not counted as part of the package (like GAP) */
  optional: boolean;
}
/** What a dealership stores: any part it changed; `slides` replaces the whole presentation */
export type ScreenOverrides = Partial<{ cards: ScreenCard[]; warranty: ScreenPanel; costs: ScreenPanel; slides: Slide[] }>;

/**
 * Built from the approved talking points (Beats 6-21), TXM's approved answers and corrections
 * (labor $180-200 an hour, 2026-11-24; GAP, 2026-11-25). Terms: 10-year bumper-to-bumper and 5-year
 * maintenance, as the script's beats say (the client's choice, 2026-11-30; TXM's conflict is still open).
 * No blanket "100% protected" claims.
 */
export const DEFAULT_SCREEN: CustomerScreen = {
  cards: [
    {
      key: "vsc",
      title: "10-Year / 100,000-Mile Bumper-to-Bumper Warranty",
      subtitle: "A true blanket cover warranty, zero deductible",
      bullets: [
        "Engine, transmission, drive axle and four-wheel drive",
        "Suspension, steering, cooling system and air conditioning",
        "Sensors, electronics and all the technology",
        "Parts and labor, zero deductible, at any of our service locations",
      ],
    },
    {
      key: "tire_wheel",
      title: "5-Year Tire and Wheel Cover",
      subtitle: "Road hazards, potholes and rim damage",
      bullets: ["Two sets of tires over the next five years", "About $350 per tire, plus $125 installation", "Almost $4,000 in out-of-pocket savings", "Road hazards, punctures, blowouts and curb rash"],
    },
    {
      key: "maintenance",
      title: "5-Year Maintenance Package",
      subtitle: "Synthetic oil changes, filters and tire rotations",
      bullets: ["Full synthetic oil changes ($125 each)", "Engine and cabin air filters ($29 each)", "Tire rotations ($140 each)", "The only thing left to pay for is gas"],
    },
    {
      key: "gap",
      title: "GAP Coverage",
      subtitle: "The gap between your insurance payout and your loan",
      bullets: [
        "Covers what you still owe if the car is totaled or stolen",
        "The GAP term matches your loan term",
        "Cancelable any time with a pro-rated refund",
        "The exact terms are in your contract",
      ],
    },
  ],
  warranty: {
    title: "Your factory warranty",
    items: [],
    note: "Covers defects only: anything mis-designed, mis-built or mis-installed. Wear and tear isn't covered.",
  },
  costs: {
    title: "What wear and tear can cost",
    items: [
      { label: "Engine replacement", value: "$7,000" },
      { label: "Transmission replacement", value: "$6,000" },
      { label: "Air conditioning", value: "$4,000" },
      { label: "Dashboard screens and sensors", value: "$6,500 – $8,500" },
      { label: "Labor", value: "$180 – $200 an hour, 10–15 hours" },
    ],
    note: "Climate, road conditions and driving habits cause most breakdowns, and wear and tear is the owner's cost.",
  },
};

const NUM_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifty: 50, sixty: 60, seventy: 70 };
/** "three years thirty-six thousand mile" -> "3 years / 36,000 miles" */
export function warrantyTermText(spoken: string): string {
  const m = /^(\w+) years? (.+?) thousand mile/.exec(spoken.trim().toLowerCase());
  if (!m) return spoken;
  const years = NUM_WORDS[m[1]] ?? m[1];
  const parts = m[2].replace(/^one hundred$/, "hundred").split(/[- ]/).filter((w) => w !== "and");
  const thousands = parts[0] === "hundred" ? 100 : parts.reduce((n, w) => n + (NUM_WORDS[w] ?? (w === "thirty" ? 30 : w === "forty" ? 40 : 0)), 0);
  return `${years} years / ${thousands.toLocaleString("en-US")},000 miles`;
}

/** The brand's factory-warranty items, from TXM's table */
export function warrantyItems(make: string | undefined): ScreenItem[] {
  const w = factoryWarranty(make);
  if (!w) return [];
  return [
    { label: "Basic limited warranty", value: warrantyTermText(w.basic) },
    { label: "Powertrain (engine and transmission)", value: warrantyTermText(w.powertrain) },
  ];
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\r\n/g, "\n").trim().slice(0, max) : "");
const items = (v: unknown): ScreenItem[] =>
  (Array.isArray(v) ? v : [])
    .map((i) => ({ label: text((i as ScreenItem)?.label, 120), value: text((i as ScreenItem)?.value, 120) }))
    .filter((i) => i.label || i.value)
    .slice(0, 8);
const panel = (v: unknown): ScreenPanel | undefined => {
  if (!v || typeof v !== "object") return undefined;
  const p = v as Record<string, unknown>;
  return { title: text(p.title, 120), items: items(p.items), note: text(p.note, 400) };
};

/** A screen as stored or submitted, tidied (only the parts it has) */
export function normalizeScreen(raw: unknown): ScreenOverrides {
  if (!raw || typeof raw !== "object") return {};
  const r = raw as Record<string, unknown>;
  const out: ScreenOverrides = {};
  if (Array.isArray(r.cards)) {
    const cards = r.cards
      .filter((c) => c && CARD_KEYS.includes((c as ScreenCard).key))
      .map((c) => ({
        key: (c as ScreenCard).key,
        title: text((c as ScreenCard).title, 120),
        subtitle: text((c as ScreenCard).subtitle, 160),
        bullets: (Array.isArray((c as ScreenCard).bullets) ? (c as ScreenCard).bullets : []).map((b) => text(b, 200)).filter(Boolean).slice(0, 8),
      }))
      .filter((c) => c.title);
    if (cards.length) out.cards = cards;
  }
  if (Array.isArray(r.slides)) {
    const slides = normalizeSlides(r.slides);
    if (slides.length) out.slides = slides;
  }
  const w = panel(r.warranty);
  if (w && (w.title || w.items.length || w.note)) out.warranty = w;
  const c = panel(r.costs);
  if (c && (c.title || c.items.length || c.note)) out.costs = c;
  return out;
}

export const SLIDE_LIMIT = 20;
const slug = (v: string) =>
  v
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
const words = (v: unknown): string[] =>
  (Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : [])
    .map((w) => text(w, 40))
    .filter(Boolean)
    .slice(0, 12);

/**
 * A slide list as stored or submitted, tidied: known kinds, unique ids, at most one price and one
 * summary slide (they are added at the end when missing: the engine shows them by itself).
 */
export function normalizeSlides(raw: unknown[]): Slide[] {
  const out: Slide[] = [];
  const ids = new Set<string>();
  for (const x of raw.slice(0, SLIDE_LIMIT + 2)) {
    if (!x || typeof x !== "object") continue;
    const r = x as Record<string, unknown>;
    const kind: SlideKind = SLIDE_KINDS.includes(r.kind as SlideKind) ? (r.kind as SlideKind) : "info";
    if ((kind === "price" || kind === "summary") && out.some((o) => o.kind === kind)) continue;
    const title = text(r.title, 120) || (kind === "price" ? "Your complete protection package" : kind === "summary" ? "Your protection" : "");
    if (!title) continue;
    const base = slug(text(r.id, 40)) || (kind === "price" || kind === "summary" ? kind : slug(title)) || kind;
    let id = base;
    for (let n = 2; ids.has(id); n++) id = `${base.slice(0, 36)}_${n}`;
    ids.add(id);
    out.push({
      id,
      kind,
      title,
      subtitle: text(r.subtitle, 160),
      bullets: (Array.isArray(r.bullets) ? r.bullets : []).map((b) => text(b, 200)).filter(Boolean).slice(0, 8),
      rows: items(r.rows),
      note: text(r.note, 400),
      topics: words(r.topics),
      optional: kind === "product" && r.optional === true,
    });
  }
  return withPriceAndSummary(out).slice(0, SLIDE_LIMIT);
}

function withPriceAndSummary(slides: Slide[]): Slide[] {
  const out = [...slides];
  const blank = { subtitle: "", bullets: [], rows: [], note: "", topics: [], optional: false };
  if (!out.some((s) => s.kind === "price")) out.push({ id: out.some((s) => s.id === "price") ? "price_slide" : "price", kind: "price", title: "Your complete protection package", ...blank });
  if (!out.some((s) => s.kind === "summary")) out.push({ id: out.some((s) => s.id === "summary") ? "summary_slide" : "summary", kind: "summary", title: "Your protection", ...blank });
  return out;
}

/** Why a screen can't be saved (empty = fine) */
export function screenProblems(raw: unknown): string[] {
  const s = normalizeScreen(raw);
  const problems: string[] = [];
  const blanket = /\b100\s*%\s*(protected|covered|cover)|\bcovers everything\b|\beverything (is )?covered\b/i;
  const slides = s.slides ?? [];
  if (Array.isArray((raw as { slides?: unknown })?.slides) && ((raw as { slides: unknown[] }).slides.length > SLIDE_LIMIT)) problems.push(`more than ${SLIDE_LIMIT} slides`);
  for (const sl of slides) {
    if ((sl.kind === "info" || sl.kind === "facts" || sl.kind === "product") && !sl.topics.length) {
      problems.push(`the slide "${sl.title.slice(0, 40)}" needs at least one "show when Max talks about" word, or Max can never put it on screen`);
    }
    if (sl.kind === "facts" && !sl.rows.length && sl.id !== "warranty") problems.push(`the facts slide "${sl.title.slice(0, 40)}" has no rows`);
  }
  if (slides.length && !slides.some((sl) => sl.kind === "product")) problems.push("the presentation has no product slide: the price and summary slides list the products");
  const all = [
    ...(s.cards ?? []).flatMap((c) => [c.title, c.subtitle, ...c.bullets]),
    ...[s.warranty, s.costs].flatMap((p) => (p ? [p.title, p.note, ...p.items.flatMap((i) => [i.label, i.value])] : [])),
    ...slides.flatMap((sl) => [sl.title, sl.subtitle, sl.note, ...sl.bullets, ...sl.rows.flatMap((i) => [i.label, i.value])]),
  ];
  const bad = all.find((t) => blanket.test(t));
  if (bad) problems.push(`"${bad.slice(0, 60)}" is a blanket claim ("100% protected", "everything covered"): say what is covered instead`);
  return problems;
}

/** The screen a call shows: the dealership's changes over the defaults, the brand's factory warranty */
export function screenFor(overridesRaw: unknown, make: string | undefined): CustomerScreen {
  const o = normalizeScreen(overridesRaw);
  if (o.slides) {
    // A slide list: the call app's fixed cards and panels from the slides with today's ids
    const byId = new Map(o.slides.map((sl) => [sl.id, sl]));
    const cards = DEFAULT_SCREEN.cards.map((d) => {
      const sl = byId.get(CARD_SLIDE[d.key]);
      return sl ? { key: d.key, title: sl.title, subtitle: sl.subtitle, bullets: sl.bullets } : d;
    });
    const fromSlide = (id: string, d: ScreenPanel): ScreenPanel => {
      const sl = byId.get(id);
      return sl ? { title: sl.title, items: sl.rows, note: sl.note } : d;
    };
    const warranty = fromSlide("warranty", DEFAULT_SCREEN.warranty);
    return { cards, warranty: warranty.items.length ? warranty : { ...warranty, items: warrantyItems(make) }, costs: fromSlide("costs", DEFAULT_SCREEN.costs) };
  }
  const byKey = new Map((o.cards ?? []).map((c) => [c.key, c]));
  const cards = DEFAULT_SCREEN.cards.map((d) => byKey.get(d.key) ?? d);
  const warranty = o.warranty ?? { ...DEFAULT_SCREEN.warranty, items: warrantyItems(make) };
  return { cards, warranty: warranty.items.length ? warranty : { ...warranty, items: warrantyItems(make) }, costs: o.costs ?? DEFAULT_SCREEN.costs };
}

// -----------------------------------------------------------------------------------------------
// The presentation: a dealership's slides, or the default ones built from today's screen
// -----------------------------------------------------------------------------------------------
export type ScreenCall = { name: string; args: Record<string, unknown> };

/** Today's product cards, by the slide id they have in a slide list */
export const CARD_SLIDE: Record<CardKey, string> = { vsc: "bumper_to_bumper", tire_wheel: "tire_wheel", maintenance: "maintenance", gap: "gap" };
const DEFAULT_TOPICS: Record<string, string[]> = {
  warranty: ["factory warranty", "manufacturer's warranty", "powertrain", "defects"],
  costs: ["wear and tear", "repair costs", "repair bills", "breakdowns"],
  bumper_to_bumper: ["bumper-to-bumper", "blanket cover"],
  tire_wheel: ["tire and wheel", "road hazards", "potholes", "curb rash"],
  maintenance: ["maintenance package", "oil changes", "tire rotations"],
  gap: ["GAP"],
};

/** The slides a dealership that never wrote its own gets: today's screen, its wording changes included */
export function defaultSlides(overridesRaw: unknown, make: string | undefined, fillBrand = true): Slide[] {
  const scr = screenFor(overridesRaw, make);
  const o = normalizeScreen(overridesRaw);
  const blank = { subtitle: "", bullets: [] as string[], rows: [] as ScreenItem[], note: "", optional: false };
  const warrantyRows = fillBrand ? scr.warranty.items : (o.warranty?.items ?? []);
  return [
    { ...blank, id: "warranty", kind: "facts", title: scr.warranty.title, subtitle: "What the manufacturer covers", rows: warrantyRows, note: scr.warranty.note, topics: DEFAULT_TOPICS.warranty },
    { ...blank, id: "costs", kind: "facts", title: scr.costs.title, subtitle: "If something breaks", rows: scr.costs.items, note: scr.costs.note, topics: DEFAULT_TOPICS.costs },
    ...scr.cards.map((c) => ({ ...blank, id: CARD_SLIDE[c.key], kind: "product" as const, title: c.title, subtitle: c.subtitle, bullets: c.bullets, topics: DEFAULT_TOPICS[CARD_SLIDE[c.key]], optional: c.key === "gap" })),
    { ...blank, id: "price", kind: "price", title: "Your complete protection package", topics: [] },
    { ...blank, id: "summary", kind: "summary", title: "Your protection", topics: [] },
  ];
}

/**
 * The presentation a call shows: the dealership's own slides, or the defaults. A facts slide with the id
 * "warranty" and no rows shows the brand's factory warranty (unless `fillBrand` is off: the editor).
 */
export function presentationFor(overridesRaw: unknown, make: string | undefined, fillBrand = true): Slide[] {
  const o = normalizeScreen(overridesRaw);
  if (!o.slides) return defaultSlides(overridesRaw, make, fillBrand);
  if (!fillBrand) return o.slides;
  return o.slides.map((sl) => (sl.id === "warranty" && sl.kind === "facts" && !sl.rows.length ? { ...sl, rows: warrantyItems(make) } : sl));
}
export const DEFAULT_SLIDES: Slide[] = defaultSlides(undefined, undefined);

// What each of today's panels already answers to (the call app knows these tool calls; tuned in test calls)
const LEGACY_CALL: Record<string, ScreenCall> = {
  warranty: { name: "show_content", args: { item: "warranty_terms" } },
  costs: { name: "show_content", args: { item: "cost_breakdown" } },
  bumper_to_bumper: { name: "show_pricing", args: { product: "vsc" } },
  tire_wheel: { name: "show_pricing", args: { product: "tire_wheel" } },
  maintenance: { name: "show_pricing", args: { product: "maintenance" } },
  gap: { name: "show_pricing", args: { product: "gap" } },
};
const LEGACY_CUE: Record<string, RegExp> = {
  warranty: /\b(factory warranty|manufacturer'?s? warranty|powertrain|base limited|basic limited|defects? only|mis-?designed|mis-?built)\b/i,
  costs: /\b(wear and tear|labor (runs|rate|costs?|charges?)|an hour|repair bills?|engine replacement|transmission replacement|out of (your )?pocket|breakdowns? (can )?cost)\b/i,
  bumper_to_bumper: /\b(bumper[- ]to[- ]bumper|blanket cover|the wrap)\b/i,
  tire_wheel: /\b(tire and wheel|tires and wheels|road hazards?|potholes?|curb rash)\b/i,
  maintenance: /\b(maintenance (package|plan|cover)|oil changes?|tire rotations?)\b/i,
  gap: /\bGAP\b/,
};
const LEGACY_ASKED: Record<string, RegExp> = {
  warranty: /\bwarrant(y|ies)\b/i,
  costs: /\b(costs?|repairs?|labor|breakdowns?)\b/i,
  bumper_to_bumper: /\b(bumper|blanket)\b/i,
  tire_wheel: /\btires?\b|\bwheels?\b/i,
  maintenance: /\b(maintenance|oil)\b/i,
  gap: /\bGAP\b/i,
};
const LEGACY_TOPIC: Record<string, RegExp> = {
  warranty: /\b(warrant(y|ies)|manufacturer|factory|defects?|powertrain|mis-?(designed|built|installed))\b/i,
  costs: /\b(costs?|repairs?|labor|breaks?( down)?|breakdowns?|wear and tear|expens\w*|out of (your |my )?pocket|engine|transmission|parts)\b/i,
  bumper_to_bumper: /\b(bumper|blanket|mechanical|electronic|electronics|engine|transmission|wrap)\b/i,
  tire_wheel: /\b(tires?|wheels?|rims?|road hazards?|potholes?|curb|flats?|blowouts?)\b/i,
  maintenance: /\b(maintenance|oil|filters?|rotations?|service)\b/i,
  gap: /\b(gap|totaled|stolen|loan balance|still owe)\b/i,
};

/** Where a slide's words first come up in `t` (-1: not at all). An all-capitals word (GAP) matches only in capitals. */
type Matcher = (t: string) => number;
const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/['’]/g, "['’]?").replace(/[\s-]+/g, "[\\s-]+");
function wordsMatcher(list: string[]): Matcher {
  const caps = list.filter((w) => /^[A-Z0-9]{2,}$/.test(w));
  const rest = list.filter((w) => !caps.includes(w));
  const res = [
    ...(caps.length ? [new RegExp(`\\b(?:${caps.map(esc).join("|")})\\b`)] : []),
    ...(rest.length ? [new RegExp(`\\b(?:${rest.map(esc).join("|")})(?:e?s)?\\b`, "i")] : []),
  ];
  return (t) => {
    const hits = res.map((r) => r.exec(t)?.index).filter((i): i is number => i !== undefined);
    return hits.length ? Math.min(...hits) : -1;
  };
}
function anyOf(...ms: Array<Matcher | RegExp | undefined>): Matcher {
  const fs = ms.filter(Boolean).map((m) => (m instanceof RegExp ? (t: string) => m.exec(t)?.index ?? -1 : (m as Matcher)));
  return (t) => {
    const hits = fs.map((f) => f(t)).filter((i) => i >= 0);
    return hits.length ? Math.min(...hits) : -1;
  };
}

/** Slides Max can put on screen himself (the price and the summary come by themselves) */
const pickable = (slides: Slide[]) => slides.filter((s) => s.kind !== "price" && s.kind !== "summary");
/** The tool call that shows a slide: today's call for today's panels (the call app knows them), else show_slide */
export function slideCall(s: Slide): ScreenCall {
  return LEGACY_CALL[s.id] ?? { name: "show_slide", args: { id: s.id } };
}
/** A default slide whose words nobody changed keeps today's tuned triggers exactly (test calls 2026-11-30) */
const untouched = (s: Slide) => Boolean(DEFAULT_TOPICS[s.id]) && s.topics.join("|").toLowerCase() === DEFAULT_TOPICS[s.id].join("|").toLowerCase();
const cueOf = (s: Slide) => (untouched(s) ? anyOf(LEGACY_CUE[s.id]) : anyOf(LEGACY_CUE[s.id], s.topics.length ? wordsMatcher(s.topics) : undefined));
const askedOf = (s: Slide) => (untouched(s) ? anyOf(LEGACY_ASKED[s.id]) : anyOf(LEGACY_ASKED[s.id], s.topics.length ? wordsMatcher(s.topics) : undefined));
const topicOf = (s: Slide) => anyOf(LEGACY_TOPIC[s.id], s.topics.length ? wordsMatcher(s.topics) : undefined, wordsMatcher([s.title]));

/**
 * The slides Max's reply calls for, in the order he says them (the last one is what stays on screen).
 * The daily price and the deal summary are added by the engine (it knows the price and the outcome).
 */
export function screenCallsFor(say: string, slides: Slide[] = DEFAULT_SLIDES): ScreenCall[] {
  return pickable(slides)
    .map((s) => ({ at: cueOf(s)(say), call: slideCall(s) }))
    .filter((h) => h.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((h) => h.call);
}

/** The customer asks to SEE something ("can you show me what's in the package?") */
const WANTS_TO_SEE = /\b(show|see|look at|pull (it |that )?up|display|on (the |my )?screen)\b/i;
const PACKAGE = /\b(package|coverages?|protection|options|plans?|what'?s (included|covered))\b/i;

/**
 * The slides a customer's request to see something opens right away, before Max says a word about it
 * (test calls 2026-11-30: "Can you show me what the warranty covers?" opened nothing, because Max asked
 * a question first). "The package" opens every product in it. Nothing unless they ask to see.
 */
export function screenCallsForRequest(customer: string, slides: Slide[] = DEFAULT_SLIDES): ScreenCall[] {
  if (!WANTS_TO_SEE.test(customer)) return [];
  const hits: Array<{ at: number; calls: ScreenCall[] }> = pickable(slides).map((s) => ({ at: askedOf(s)(customer), calls: [slideCall(s)] }));
  const pkg = PACKAGE.exec(customer);
  if (pkg) hits.push({ at: pkg.index, calls: slides.filter((s) => s.kind === "product" && !s.optional).map(slideCall) });
  return hits
    .filter((h) => h.at >= 0)
    .sort((a, b) => a.at - b.at)
    .flatMap((h) => h.calls);
}

// -----------------------------------------------------------------------------------------------
// The AI's own pick (the "show" field of its reply), checked by code
// -----------------------------------------------------------------------------------------------
/**
 * The AI's picks that fit the turn: the slide's topic is in what Max says or what the customer said.
 * A pick that fits neither, or names no slide, is dropped (the screen never jumps to something nobody
 * is talking about).
 */
export function checkedScreenPicks(picks: string[] | undefined, customer: string, say: string, slides: Slide[] = DEFAULT_SLIDES): { accepted: ScreenCall[]; rejected: string[] } {
  const accepted: ScreenCall[] = [];
  const rejected: string[] = [];
  const byId = new Map(pickable(slides).map((s) => [s.id, s]));
  for (const id of picks ?? []) {
    const s = byId.get(id);
    const onTopic = s && (topicOf(s)(say) >= 0 || topicOf(s)(customer) >= 0 || (s.kind === "product" && !s.optional && (PACKAGE.test(say) || PACKAGE.test(customer))));
    if (s && onTopic) accepted.push(slideCall(s));
    else rejected.push(id);
  }
  return { accepted, rejected };
}

/**
 * The slides of a turn, each once: what the customer asked to see, what Max's words call for, and the
 * AI's own checked pick LAST, so the slide it chose is the one that stays on the screen.
 */
export function turnScreenCalls(customer: string, say: string, picks?: string[], slides: Slide[] = DEFAULT_SLIDES): ScreenCall[] {
  const seen = new Set<string>();
  const chosen = checkedScreenPicks(picks, customer, say, slides).accepted;
  const chosenKeys = new Set(chosen.map((c) => JSON.stringify(c)));
  const rest = [...screenCallsForRequest(customer, slides), ...screenCallsFor(say, slides)].filter((c) => !chosenKeys.has(JSON.stringify(c)));
  return [...rest, ...chosen].filter((c) => {
    const k = JSON.stringify(c);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Every word on the slides: approved content, so the guard lets Max say it */
export function slidesText(slides: Slide[]): string {
  return slides.flatMap((s) => [s.title, s.subtitle, s.note, ...s.bullets, ...s.rows.flatMap((r) => [r.label, r.value])]).filter(Boolean).join(" ");
}

/** Said to the AI once per call (in the call data): this dealership's slides, so Max can put them on screen */
export function screenNote(slides: Slide[]): string {
  const what = (s: Slide) => {
    const head = `${s.title}${s.subtitle ? ` (${s.subtitle})` : ""}${s.kind === "product" ? (s.optional ? ", an optional product" : ", a product in the package") : ""}`;
    const body = [...s.bullets, ...s.rows.map((r) => `${r.label}: ${r.value}`), ...(s.note ? [s.note] : [])];
    return body.length ? `${head}. It shows: ${body.join("; ")}` : head;
  };
  return `The customer's screen: the customer sees a screen beside you, a short presentation. You choose what it shows: in the "show" field of your reply, name the slide that fits what you're saying now (or [] to leave it as it is). The slides, in their usual order:
${pickable(slides)
  .map((s) => `- ${s.id}: ${what(s)}`)
  .join("\n")}
What the slides show is approved: you may say it. The products in the package are the ones on these slides. The price slide appears by itself when you say the price, and the summary when they say yes. When they ask to see something ("can you show me..."), put it on the screen, say so ("it's on your screen now") and walk them through it in that same reply, before any other question. Never say you can't show them something.`;
}
export const SCREEN_NOTE = screenNote(DEFAULT_SLIDES);
