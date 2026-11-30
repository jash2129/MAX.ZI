"use client";

import { useEffect, useState } from "react";

import type { CardKey, CustomerScreen } from "../../../../tavus-avatar/src/lib/customer-screen";

export type ScreenOverlay = "cards" | "warranty" | "costs" | "summary" | null;
/** The slide in front: what Max is explaining right now */
export type ScreenFocus = "warranty" | "costs" | "cards" | "price" | "summary" | null;
export interface ScreenState {
  overlay: ScreenOverlay;
  focus: ScreenFocus;
  /** slides already shown this call (the steps at the top tick off) */
  seen: Exclude<ScreenFocus, null>[];
  shown: CardKey[];
  active: CardKey | null;
  rate: number | null;
}
export const EMPTY_SCREEN: ScreenState = { overlay: null, focus: null, seen: [], shown: [], active: null, rate: null };

const see = (s: ScreenState, f: Exclude<ScreenFocus, null>): ScreenState => ({ ...s, focus: f, seen: s.seen.includes(f) ? s.seen : [...s.seen, f] });

/** One reply's panels (the engine's tool calls, same names as the call app) applied to the screen */
export function applyScreenCalls(s: ScreenState, calls: Array<{ name: string; args: Record<string, unknown> }> | undefined): ScreenState {
  let next = s;
  for (const c of calls ?? []) {
    if (c.name === "show_content") {
      const item = c.args.item;
      if (item === "warranty_terms") next = see({ ...next, overlay: "warranty" }, "warranty");
      else if (item === "cost_breakdown") next = see({ ...next, overlay: "costs" }, "costs");
      else if (item === "deal_summary") next = see({ ...next, overlay: "summary" }, "summary");
    } else if (c.name === "show_pricing" && typeof c.args.product === "string") {
      const key = c.args.product as CardKey;
      next = see({ ...next, overlay: "cards", active: key, shown: next.shown.includes(key) ? next.shown : [...next.shown, key] }, "cards");
    } else if (c.name === "show_payment_breakdown" && typeof c.args.daily_rate === "number") {
      next = see({ ...next, overlay: "cards", rate: c.args.daily_rate as number }, "price");
    }
  }
  return next;
}

const money = (n: number) => `$${n.toFixed(2)}`;

const ICON: Record<CardKey | "warranty" | "costs", string> = {
  vsc: "M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5l8-3zM9 12l2 2 4-4",
  tire_wheel: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 3v5M12 16v5M3 12h5M16 12h5",
  maintenance: "M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4 2.6-2.6z",
  gap: "M3 13l2-5a2 2 0 0 1 1.9-1.3h10.2A2 2 0 0 1 19 8l2 5v5h-3v-2H6v2H3v-5zM6.5 13h.01M17.5 13h.01",
  warranty: "M9 12l2 2 4-4M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6l7-3z",
  costs: "M12 2v20M17 6.5C17 4.6 14.8 3.5 12 3.5S7 4.6 7 6.5s2 2.8 5 3.5 5 1.6 5 3.5-2.2 3-5 3-5-1.1-5-3",
};
function Icon({ name, size = 22 }: { name: keyof typeof ICON; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICON[name]} />
    </svg>
  );
}

const STEPS: Array<[Exclude<ScreenFocus, null>, string]> = [
  ["warranty", "Factory warranty"],
  ["costs", "Repair costs"],
  ["cards", "Your coverage"],
  ["price", "Price"],
  ["summary", "Summary"],
];

/**
 * The customer's screen: what the customer sees beside Max (the "screen share"), laid out like a short
 * presentation. A slide for each thing Max explains, the steps ticking off at the top, coverage cards
 * that light up one by one (GAP only once he explains it), a big daily price, and the summary on a yes.
 * `big`: the full-screen view (for showing it to a client).
 */
export function CustomerScreenView({ screen, state, vehicle, big = false, caption }: { screen: CustomerScreen; state: ScreenState; vehicle?: string; big?: boolean; caption?: string }) {
  const cards = screen.cards.filter((c) => c.key !== "gap" || state.shown.includes("gap"));
  const active = cards.find((c) => c.key === state.active) ?? null;
  const f = state.focus;

  return (
    <div className={`cs${big ? " big" : ""}`} aria-label="The customer's screen" role="region">
      <div className="cs-top">
        <span className="cs-car">{vehicle ? `Your ${vehicle}` : "Your vehicle"}</span>
        <span className="cs-live">
          <i aria-hidden="true" />
          Shared by Max
        </span>
      </div>
      <ol className="cs-steps" aria-label="What Max has covered">
        {STEPS.map(([k, label]) => (
          <li key={k} className={f === k ? "now" : state.seen.includes(k) ? "done" : ""} aria-current={f === k ? "step" : undefined}>
            <span>{label}</span>
          </li>
        ))}
      </ol>
      {f !== null && (
        <div className="cs-stepname">
          Step {STEPS.findIndex(([k]) => k === f) + 1} of {STEPS.length} · {STEPS.find(([k]) => k === f)?.[1]}
        </div>
      )}

      <div className="cs-stage-area">
        {f === null && (
          <div className="cs-slide cs-welcome">
            <span className="cs-badge">
              <Icon name="vsc" size={28} />
            </span>
            <strong>Protecting your new vehicle</strong>
            <span>What Max explains will appear here, step by step.</span>
          </div>
        )}

        {(f === "warranty" || f === "costs") && (
          <div className="cs-slide" key={f}>
            <div className="cs-head">
              <span className="cs-badge">
                <Icon name={f} />
              </span>
              <div>
                <small>{f === "warranty" ? "What the manufacturer covers" : "If something breaks"}</small>
                <h4>{(f === "warranty" ? screen.warranty : screen.costs).title}</h4>
              </div>
            </div>
            <div className={`cs-facts${f === "warranty" ? " two" : ""}`}>
              {(f === "warranty" ? screen.warranty : screen.costs).items.map((i, n) => (
                <div key={n}>
                  <span>{i.label}</span>
                  <b>{i.value}</b>
                </div>
              ))}
            </div>
            {(f === "warranty" ? screen.warranty : screen.costs).note && <p className="cs-note">{(f === "warranty" ? screen.warranty : screen.costs).note}</p>}
          </div>
        )}

        {f === "cards" && (
          <div className="cs-slide" key={`cards-${state.active}`}>
            {active && (
              <div className="cs-feature">
                <span className="cs-badge">
                  <Icon name={active.key} size={26} />
                </span>
                <div>
                  <h4>{active.title}</h4>
                  <span className="cs-sub">{active.subtitle}</span>
                  <ul>
                    {active.bullets.map((b, n) => (
                      <li key={n}>{b}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
            <div className="cs-cards">
              {cards.map((c) => (
                <div key={c.key} className={`cs-card${state.shown.includes(c.key) ? " on" : ""}${state.active === c.key ? " active" : ""}`}>
                  <Icon name={c.key} size={18} />
                  <span>{c.title}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {f === "price" && state.rate !== null && (
          <div className="cs-slide" key={`price-${state.rate}`}>
            <div className="cs-price">
              <small>Your complete protection package</small>
              <b>
                {money(state.rate)}
                <span> a day</span>
              </b>
            </div>
            <div className="cs-cards">
              {cards.map((c) => (
                <div key={c.key} className="cs-card on">
                  <Icon name={c.key} size={18} />
                  <span>{c.title}</span>
                  <em aria-label="included">✓</em>
                </div>
              ))}
            </div>
          </div>
        )}

        {f === "summary" && (
          <div className="cs-slide" key="summary">
            <div className="cs-head">
              <span className="cs-badge ok">✓</span>
              <div>
                <small>Your choice</small>
                <h4>Your protection</h4>
              </div>
            </div>
            <ul className="cs-check">
              {cards.map((c) => (
                <li key={c.key}>
                  <span aria-hidden="true">✓</span>
                  <b>{c.title}</b>
                  <small>{c.subtitle}</small>
                </li>
              ))}
            </ul>
            {state.rate !== null && (
              <div className="cs-price small">
                <small>Your daily price</small>
                <b>
                  {money(state.rate)}
                  <span> a day</span>
                </b>
              </div>
            )}
          </div>
        )}
      </div>

      {big && caption && (
        <p className="cs-caption">
          <b>Max:</b> {caption}
        </p>
      )}
    </div>
  );
}

/** The screen in the test panel, with a button to open it full screen (Esc or the button closes it) */
export function CustomerScreenFrame(props: { screen: CustomerScreen; state: ScreenState; vehicle?: string; caption?: string }) {
  const [big, setBig] = useState(false);
  useEffect(() => {
    if (!big) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setBig(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [big]);
  return (
    <div className="cs-frame">
      <CustomerScreenView {...props} />
      <button type="button" className="cs-expand" onClick={() => setBig(true)} aria-label="Show the customer's screen full screen">
        ⤢ Full screen
      </button>
      {big && (
        <div className="cs-overlay" role="dialog" aria-modal="true" aria-label="The customer's screen, full screen">
          <CustomerScreenView {...props} big />
          <button type="button" className="cs-close" onClick={() => setBig(false)}>
            Close (Esc)
          </button>
        </div>
      )}
    </div>
  );
}
