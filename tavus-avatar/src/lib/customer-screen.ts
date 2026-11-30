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
/** What a dealership stores: any part it changed */
export type ScreenOverrides = Partial<{ cards: ScreenCard[]; warranty: ScreenPanel; costs: ScreenPanel }>;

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
  const w = panel(r.warranty);
  if (w && (w.title || w.items.length || w.note)) out.warranty = w;
  const c = panel(r.costs);
  if (c && (c.title || c.items.length || c.note)) out.costs = c;
  return out;
}

/** Why a screen can't be saved (empty = fine) */
export function screenProblems(raw: unknown): string[] {
  const s = normalizeScreen(raw);
  const problems: string[] = [];
  const blanket = /\b100\s*%\s*(protected|covered|cover)|\bcovers everything\b|\beverything (is )?covered\b/i;
  const all = [...(s.cards ?? []).flatMap((c) => [c.title, c.subtitle, ...c.bullets]), ...[s.warranty, s.costs].flatMap((p) => (p ? [p.title, p.note, ...p.items.flatMap((i) => [i.label, i.value])] : []))];
  const bad = all.find((t) => blanket.test(t));
  if (bad) problems.push(`"${bad.slice(0, 60)}" is a blanket claim ("100% protected", "everything covered"): say what is covered instead`);
  return problems;
}

/** The screen a call shows: the dealership's changes over the defaults, the brand's factory warranty */
export function screenFor(overridesRaw: unknown, make: string | undefined): CustomerScreen {
  const o = normalizeScreen(overridesRaw);
  const byKey = new Map((o.cards ?? []).map((c) => [c.key, c]));
  const cards = DEFAULT_SCREEN.cards.map((d) => byKey.get(d.key) ?? d);
  const warranty = o.warranty ?? { ...DEFAULT_SCREEN.warranty, items: warrantyItems(make) };
  return { cards, warranty: warranty.items.length ? warranty : { ...warranty, items: warrantyItems(make) }, costs: o.costs ?? DEFAULT_SCREEN.costs };
}

// -----------------------------------------------------------------------------------------------
// Which panel Max's words call for. Code decides, from what Max just said, so the screen never shows
// something different from what he is saying. Same tool names the call app already handles.
// -----------------------------------------------------------------------------------------------
export type ScreenCall = { name: string; args: Record<string, unknown> };

const CUES: Array<[RegExp, ScreenCall]> = [
  [/\b(factory warranty|manufacturer'?s? warranty|powertrain|base limited|basic limited|defects? only|mis-?designed|mis-?built)\b/i, { name: "show_content", args: { item: "warranty_terms" } }],
  [/\b(wear and tear|labor (runs|rate|costs?|charges?)|an hour|repair bills?|engine replacement|transmission replacement|out of (your )?pocket|breakdowns? (can )?cost)\b/i, { name: "show_content", args: { item: "cost_breakdown" } }],
  [/\b(bumper[- ]to[- ]bumper|blanket cover|the wrap)\b/i, { name: "show_pricing", args: { product: "vsc" } }],
  [/\b(tire and wheel|tires and wheels|road hazards?|potholes?|curb rash)\b/i, { name: "show_pricing", args: { product: "tire_wheel" } }],
  [/\b(maintenance (package|plan|cover)|oil changes?|tire rotations?)\b/i, { name: "show_pricing", args: { product: "maintenance" } }],
  [/\bGAP\b/, { name: "show_pricing", args: { product: "gap" } }],
];

/**
 * The panels Max's reply calls for, in the order he says them (the last one is what stays on screen).
 * The daily price and the deal summary are added by the engine (it knows the price and the outcome).
 */
export function screenCallsFor(say: string): ScreenCall[] {
  const hits: Array<{ at: number; call: ScreenCall }> = [];
  for (const [re, call] of CUES) {
    const m = re.exec(say);
    if (m) hits.push({ at: m.index, call });
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.call);
}

/** The customer asks to SEE something ("can you show me what's in the package?") */
const WANTS_TO_SEE = /\b(show|see|look at|pull (it |that )?up|display|on (the |my )?screen)\b/i;
const ASKED: Array<[RegExp, ScreenCall[]]> = [
  [/\bwarrant(y|ies)\b/i, [{ name: "show_content", args: { item: "warranty_terms" } }]],
  [/\b(costs?|repairs?|labor|breakdowns?)\b/i, [{ name: "show_content", args: { item: "cost_breakdown" } }]],
  [
    /\b(package|coverages?|protection|options|plans?|what'?s (included|covered))\b/i,
    (["vsc", "tire_wheel", "maintenance"] as CardKey[]).map((product) => ({ name: "show_pricing", args: { product } })),
  ],
  [/\b(bumper|blanket)\b/i, [{ name: "show_pricing", args: { product: "vsc" } }]],
  [/\btires?\b|\bwheels?\b/i, [{ name: "show_pricing", args: { product: "tire_wheel" } }]],
  [/\b(maintenance|oil)\b/i, [{ name: "show_pricing", args: { product: "maintenance" } }]],
  [/\bGAP\b/i, [{ name: "show_pricing", args: { product: "gap" } }]],
];

/**
 * The panels a customer's request to see something opens right away, before Max says a word about it
 * (test calls 2026-11-30: "Can you show me what the warranty covers?" opened nothing, because Max asked
 * a question first). Nothing unless they ask to see.
 */
export function screenCallsForRequest(customer: string): ScreenCall[] {
  if (!WANTS_TO_SEE.test(customer)) return [];
  const hits: Array<{ at: number; calls: ScreenCall[] }> = [];
  for (const [re, calls] of ASKED) {
    const m = re.exec(customer);
    if (m) hits.push({ at: m.index, calls });
  }
  return hits.sort((a, b) => a.at - b.at).flatMap((h) => h.calls);
}

/** The panels of a turn: what the customer asked to see, then what Max's words call for, each once */
export function turnScreenCalls(customer: string, say: string): ScreenCall[] {
  const seen = new Set<string>();
  return [...screenCallsForRequest(customer), ...screenCallsFor(say)].filter((c) => {
    const k = JSON.stringify(c);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Said to the AI once per call (in the call data): what the customer sees, so Max can point to it */
export const SCREEN_NOTE =
  "The customer's screen: the customer sees a screen beside you. When you talk about the factory warranty, repair costs, a coverage or the price, the matching panel appears on it by itself, and the deal summary appears when they say yes. When they ask to see something (\"can you show me...\"), it is already on their screen: say so (\"it's on your screen now\") and walk them through it in that same reply, before any other question. Never say you can't show them something.";
