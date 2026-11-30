"use client";

import type { CardKey, CustomerScreen } from "../../../../tavus-avatar/src/lib/customer-screen";

export type ScreenOverlay = "cards" | "warranty" | "costs" | "summary" | null;
export interface ScreenState {
  overlay: ScreenOverlay;
  shown: CardKey[];
  active: CardKey | null;
  rate: number | null;
}
export const EMPTY_SCREEN: ScreenState = { overlay: null, shown: [], active: null, rate: null };

/** One reply's panels (the engine's tool calls, same names as the call app) applied to the screen */
export function applyScreenCalls(s: ScreenState, calls: Array<{ name: string; args: Record<string, unknown> }> | undefined): ScreenState {
  let next = s;
  for (const c of calls ?? []) {
    if (c.name === "show_content") {
      const item = c.args.item;
      if (item === "warranty_terms") next = { ...next, overlay: "warranty" };
      else if (item === "cost_breakdown") next = { ...next, overlay: "costs" };
      else if (item === "deal_summary") next = { ...next, overlay: "summary" };
    } else if (c.name === "show_pricing" && typeof c.args.product === "string") {
      const key = c.args.product as CardKey;
      next = { ...next, overlay: "cards", active: key, shown: next.shown.includes(key) ? next.shown : [...next.shown, key] };
    } else if (c.name === "show_payment_breakdown" && typeof c.args.daily_rate === "number") {
      next = { ...next, overlay: "cards", rate: c.args.daily_rate as number };
    }
  }
  return next;
}

const money = (n: number) => `$${n.toFixed(2)}`;

/**
 * The customer's screen: what the customer sees beside Max (the "screen share"). Coverage cards light
 * up as Max explains each one; the GAP card appears only once he explains GAP.
 */
export function CustomerScreenView({ screen, state, vehicle }: { screen: CustomerScreen; state: ScreenState; vehicle?: string }) {
  const visibleCards = screen.cards.filter((c) => c.key !== "gap" || state.shown.includes("gap"));
  return (
    <div className="cs" aria-label="The customer's screen" role="region">
      <div className="cs-top">
        <span>{vehicle ? `Your ${vehicle}` : "Your vehicle"}</span>
        <span className="cs-live">Shared screen</span>
      </div>

      {state.overlay === null && (
        <div className="cs-empty">
          <strong>Your protection options</strong>
          <span>What Max explains appears here.</span>
        </div>
      )}

      {state.overlay === "warranty" && (
        <div className="cs-panel">
          <h4>{screen.warranty.title}</h4>
          <ul className="cs-items">
            {screen.warranty.items.map((i, n) => (
              <li key={n}>
                <span>{i.label}</span>
                <b>{i.value}</b>
              </li>
            ))}
          </ul>
          {screen.warranty.note && <p className="cs-note">{screen.warranty.note}</p>}
        </div>
      )}

      {state.overlay === "costs" && (
        <div className="cs-panel">
          <h4>{screen.costs.title}</h4>
          <ul className="cs-items">
            {screen.costs.items.map((i, n) => (
              <li key={n}>
                <span>{i.label}</span>
                <b>{i.value}</b>
              </li>
            ))}
          </ul>
          {screen.costs.note && <p className="cs-note">{screen.costs.note}</p>}
        </div>
      )}

      {state.overlay === "cards" && (
        <div className="cs-panel">
          <div className="cs-cards">
            {visibleCards.map((c) => {
              const on = state.shown.includes(c.key);
              return (
                <div key={c.key} className={`cs-card${on ? " on" : ""}${state.active === c.key ? " active" : ""}`}>
                  <b>{c.title}</b>
                  <span className="cs-sub">{c.subtitle}</span>
                  {on && (
                    <ul>
                      {c.bullets.map((b, n) => (
                        <li key={n}>{b}</li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
          {state.rate !== null && (
            <div className="cs-rate">
              <span>Everything above, for</span>
              <b>{money(state.rate)} a day</b>
              <span className="cs-sub">About the price of a coffee a day</span>
            </div>
          )}
        </div>
      )}

      {state.overlay === "summary" && (
        <div className="cs-panel">
          <h4>Your protection</h4>
          <ul className="cs-items">
            {screen.cards
              .filter((c) => c.key !== "gap" || state.shown.includes("gap"))
              .map((c) => (
                <li key={c.key}>
                  <span>{c.title}</span>
                  <b>Included</b>
                </li>
              ))}
          </ul>
          {state.rate !== null && (
            <div className="cs-rate">
              <span>Your daily price</span>
              <b>{money(state.rate)} a day</b>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
