"use client";

import { useEffect, useState } from "react";

import type { Slide } from "../../../../tavus-avatar/src/lib/customer-screen";

/** Where the presentation is: the slide in front, the slides shown so far, the products explained, the price */
export interface ScreenState {
  focus: string | null;
  seen: string[];
  explained: string[];
  rate: number | null;
}
export const EMPTY_SCREEN: ScreenState = { focus: null, seen: [], explained: [], rate: null };

/** Today's tool calls (the call app's names) and their slide ids */
const ITEM_SLIDE: Record<string, string> = { warranty_terms: "warranty", cost_breakdown: "costs" };
const PRODUCT_SLIDE: Record<string, string> = { vsc: "bumper_to_bumper", tire_wheel: "tire_wheel", maintenance: "maintenance", gap: "gap" };

/** One reply's tool calls applied to the presentation (unknown slides are ignored) */
export function applyScreenCalls(slides: Slide[], s: ScreenState, calls: Array<{ name: string; args: Record<string, unknown> }> | undefined): ScreenState {
  let next = s;
  const go = (id: string | undefined, rate?: number) => {
    const slide = id ? slides.find((x) => x.id === id) : undefined;
    if (!slide) return;
    next = {
      focus: slide.id,
      seen: next.seen.includes(slide.id) ? next.seen : [...next.seen, slide.id],
      explained: slide.kind === "product" && !next.explained.includes(slide.id) ? [...next.explained, slide.id] : next.explained,
      rate: rate ?? next.rate,
    };
  };
  for (const c of calls ?? []) {
    if (c.name === "show_slide") go(String(c.args.id ?? ""));
    else if (c.name === "show_content") {
      if (c.args.item === "deal_summary") go(slides.find((x) => x.kind === "summary")?.id);
      else go(ITEM_SLIDE[String(c.args.item)]);
    } else if (c.name === "show_pricing") go(PRODUCT_SLIDE[String(c.args.product)] ?? String(c.args.product));
    else if (c.name === "show_payment_breakdown" && typeof c.args.daily_rate === "number") go(slides.find((x) => x.kind === "price")?.id, c.args.daily_rate as number);
  }
  return next;
}

const money = (n: number) => `$${n.toFixed(2)}`;

const PATH: Record<string, string> = {
  bumper_to_bumper: "M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5l8-3zM9 12l2 2 4-4",
  tire_wheel: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 3v5M12 16v5M3 12h5M16 12h5",
  maintenance: "M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4 2.6-2.6z",
  gap: "M3 13l2-5a2 2 0 0 1 1.9-1.3h10.2A2 2 0 0 1 19 8l2 5v5h-3v-2H6v2H3v-5zM6.5 13h.01M17.5 13h.01",
  warranty: "M9 12l2 2 4-4M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6l7-3z",
  costs: "M12 2v20M17 6.5C17 4.6 14.8 3.5 12 3.5S7 4.6 7 6.5s2 2.8 5 3.5 5 1.6 5 3.5-2.2 3-5 3-5-1.1-5-3",
  info: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v6M12 7.5h.01",
  facts: "M4 6h16M4 12h16M4 18h10",
  product: "M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5l8-3z",
};
function Icon({ slide, size = 22 }: { slide: Slide; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATH[slide.id] ?? PATH[slide.kind] ?? PATH.info} />
    </svg>
  );
}

/** The steps at the top: one per slide, the products together as one step */
function stepsOf(slides: Slide[]): Array<{ key: string; label: string; ids: string[] }> {
  const out: Array<{ key: string; label: string; ids: string[] }> = [];
  for (const s of slides) {
    const last = out[out.length - 1];
    if (s.kind === "product") {
      if (last?.key === "coverage") last.ids.push(s.id);
      else out.push({ key: "coverage", label: "Your coverage", ids: [s.id] });
    } else out.push({ key: s.id, label: s.kind === "price" ? "Price" : s.kind === "summary" ? "Summary" : s.title, ids: [s.id] });
  }
  return out;
}

/**
 * The customer's screen: what the customer sees beside Max (the "screen share"), laid out as the
 * dealership's own presentation. A slide for each thing Max explains, the steps ticking off at the top,
 * products lighting up one by one (optional ones only once he explains them), a big daily price, and the
 * summary on a yes. `big`: the full-screen view (for showing it to a client).
 */
export function CustomerScreenView({ slides, state, vehicle, big = false, caption }: { slides: Slide[]; state: ScreenState; vehicle?: string; big?: boolean; caption?: string }) {
  const slide = slides.find((s) => s.id === state.focus) ?? null;
  const products = slides.filter((s) => s.kind === "product" && (!s.optional || state.explained.includes(s.id)));
  const steps = stepsOf(slides);
  const stepAt = slide ? steps.findIndex((st) => st.ids.includes(slide.id)) : -1;

  return (
    <div className={`cs${big ? " big" : ""}`} aria-label="The customer's screen" role="region">
      <div className="cs-top">
        <span className="cs-car">{vehicle ? `Your ${vehicle}` : "Your vehicle"}</span>
        <span className="cs-live">
          <i aria-hidden="true" />
          Shared by Max
        </span>
      </div>
      <ol className="cs-steps" aria-label="What Max has covered" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
        {steps.map((st, i) => (
          <li key={st.key} className={i === stepAt ? "now" : st.ids.some((id) => state.seen.includes(id)) ? "done" : ""} aria-current={i === stepAt ? "step" : undefined}>
            <span>{st.label}</span>
          </li>
        ))}
      </ol>
      {stepAt >= 0 && (
        <div className="cs-stepname">
          Step {stepAt + 1} of {steps.length} · {steps[stepAt].label}
        </div>
      )}

      <div className="cs-stage-area">
        {!slide && (
          <div className="cs-slide cs-welcome">
            <span className="cs-badge">
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <path d={PATH.product} />
              </svg>
            </span>
            <strong>Protecting your new vehicle</strong>
            <span>What Max explains will appear here, step by step.</span>
          </div>
        )}

        {slide && (slide.kind === "info" || slide.kind === "facts") && (
          <div className="cs-slide" key={slide.id}>
            <div className="cs-head">
              <span className="cs-badge">
                <Icon slide={slide} />
              </span>
              <div>
                {slide.subtitle && <small>{slide.subtitle}</small>}
                <h4>{slide.title}</h4>
              </div>
            </div>
            {slide.kind === "facts" && slide.rows.length > 0 && (
              <div className={`cs-facts${slide.rows.length === 2 ? " two" : ""}`}>
                {slide.rows.map((i, n) => (
                  <div key={n}>
                    <span>{i.label}</span>
                    <b>{i.value}</b>
                  </div>
                ))}
              </div>
            )}
            {slide.bullets.length > 0 && (
              <ul className="cs-points">
                {slide.bullets.map((b, n) => (
                  <li key={n}>{b}</li>
                ))}
              </ul>
            )}
            {slide.note && <p className="cs-note">{slide.note}</p>}
          </div>
        )}

        {slide && slide.kind === "product" && (
          <div className="cs-slide" key={slide.id}>
            <div className="cs-feature">
              <span className="cs-badge">
                <Icon slide={slide} size={26} />
              </span>
              <div>
                <h4>{slide.title}</h4>
                {slide.subtitle && <span className="cs-sub">{slide.subtitle}</span>}
                {slide.bullets.length > 0 && (
                  <ul>
                    {slide.bullets.map((b, n) => (
                      <li key={n}>{b}</li>
                    ))}
                  </ul>
                )}
                {slide.note && <p className="cs-note" style={{ marginTop: 8 }}>{slide.note}</p>}
              </div>
            </div>
            <div className="cs-cards">
              {products.map((c) => (
                <div key={c.id} className={`cs-card${state.explained.includes(c.id) ? " on" : ""}${c.id === slide.id ? " active" : ""}`}>
                  <Icon slide={c} size={18} />
                  <span>{c.title}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {slide && slide.kind === "price" && (
          <div className="cs-slide" key={`price-${state.rate}`}>
            <div className="cs-price">
              <small>{slide.title}</small>
              {state.rate !== null && (
                <b>
                  {money(state.rate)}
                  <span> a day</span>
                </b>
              )}
              {slide.subtitle && <span className="cs-sub">{slide.subtitle}</span>}
            </div>
            <div className="cs-cards">
              {products.map((c) => (
                <div key={c.id} className="cs-card on">
                  <Icon slide={c} size={18} />
                  <span>{c.title}</span>
                  <em aria-label="included">✓</em>
                </div>
              ))}
            </div>
          </div>
        )}

        {slide && slide.kind === "summary" && (
          <div className="cs-slide" key={slide.id}>
            <div className="cs-head">
              <span className="cs-badge ok">✓</span>
              <div>
                <small>{slide.subtitle || "Your choice"}</small>
                <h4>{slide.title}</h4>
              </div>
            </div>
            <ul className="cs-check">
              {products.map((c) => (
                <li key={c.id}>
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
export function CustomerScreenFrame(props: { slides: Slide[]; state: ScreenState; vehicle?: string; caption?: string }) {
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
