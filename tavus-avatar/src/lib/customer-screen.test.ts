/** The customer's screen (screen share): wording, the brand's factory warranty, which panel when */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getOrCreateCallState, processControllerTurn, resetCallState } from "./beat-controller";
import { DEFAULT_SCREEN, SCREEN_NOTE, screenCallsFor, screenFor, screenProblems, warrantyTermText } from "./customer-screen";
import { DEFAULT_DEAL_CONFIG } from "./deal-config";
import { buildNativeSystemPrompt } from "./native-engine";

describe("the screen's wording", () => {
  it("the brand's factory warranty, as numbers", () => {
    expect(warrantyTermText("three years thirty-six thousand mile")).toBe("3 years / 36,000 miles");
    expect(warrantyTermText("ten years one hundred thousand mile")).toBe("10 years / 100,000 miles");
    const mazda = screenFor(undefined, "Mazda");
    expect(mazda.warranty.items.map((i) => i.value)).toEqual(["3 years / 36,000 miles", "5 years / 60,000 miles"]);
    expect(screenFor(undefined, "Hyundai").warranty.items[1].value).toBe("10 years / 100,000 miles");
  });

  it("defaults: 10-year bumper-to-bumper, 5-year maintenance, labor $180-200, no blanket claims", () => {
    const s = screenFor(undefined, "Mazda");
    expect(s.cards.find((c) => c.key === "vsc")!.title).toMatch(/^10-Year/);
    expect(s.cards.find((c) => c.key === "maintenance")!.title).toMatch(/^5-Year/);
    expect(s.costs.items.find((i) => i.label === "Labor")!.value).toMatch(/\$180 – \$200/);
    expect(JSON.stringify(DEFAULT_SCREEN)).not.toMatch(/100%|covers everything/i);
    expect(screenProblems(DEFAULT_SCREEN)).toEqual([]);
  });

  it("a dealership's wording replaces only what it changed", () => {
    const s = screenFor({ cards: [{ key: "gap", title: "GAP", subtitle: "x", bullets: ["y"] }] }, "Mazda");
    expect(s.cards.find((c) => c.key === "gap")!.title).toBe("GAP");
    expect(s.cards.find((c) => c.key === "vsc")!.title).toBe(DEFAULT_SCREEN.cards[0].title);
    expect(screenProblems({ cards: [{ key: "vsc", title: "Your car is 100% protected", subtitle: "", bullets: [] }] })[0]).toMatch(/blanket claim/);
  });
});

describe("which panel Max's words open", () => {
  it("topic by topic, in the order he says them", () => {
    expect(screenCallsFor("Mazda's factory warranty covers defects only.")).toEqual([{ name: "show_content", args: { item: "warranty_terms" } }]);
    expect(screenCallsFor("Labor runs one hundred eighty to two hundred dollars an hour.")).toEqual([{ name: "show_content", args: { item: "cost_breakdown" } }]);
    expect(screenCallsFor("The tire and wheel cover, and then the maintenance package.").map((c) => c.args.product)).toEqual(["tire_wheel", "maintenance"]);
    expect(screenCallsFor("GAP covers what you still owe.")).toEqual([{ name: "show_pricing", args: { product: "gap" } }]);
    expect(screenCallsFor("How has your day been?")).toEqual([]);
  });

  it("Max is told the customer sees the screen", () => {
    const sys = buildNativeSystemPrompt({ vehicle: "2026 Mazda CX-5", talkingPoints: [], facts: "", disclosure: "D." });
    expect(sys).toContain(SCREEN_NOTE);
    expect(SCREEN_NOTE).toMatch(/Never say you can't show them something/);
  });
});

describe("in a call", () => {
  const ENV = { ...process.env };
  let replies: string[] = [];
  beforeEach(() => {
    process.env.MAX_MODE = "native";
    process.env.OPENAI_API_KEY = "k";
    let i = 0;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: replies[Math.min(i++, replies.length - 1)] } }] }), { status: 200 })));
  });
  afterEach(() => {
    process.env = { ...ENV };
    vi.unstubAllGlobals();
  });
  const call = () => {
    const sid = `screen_${Math.random().toString(36).slice(2)}`;
    resetCallState(sid);
    const st = getOrCreateCallState(sid);
    st.free_disclosure_given = true;
    st.step0_completed = true;
    st.current_beat = 1;
    st.native_replies = 3;
    return sid;
  };

  it("a coverage, then the price, then the deal summary on a yes", async () => {
    const sid = call();
    replies = [JSON.stringify({ say: "The tire and wheel cover handles road hazards and potholes. What do you drive on most?", outcome: "open" })];
    expect((await processControllerTurn(sid, "What about tires?", DEFAULT_DEAL_CONFIG)).toolCalls).toEqual([{ name: "show_pricing", args: { product: "tire_wheel" } }]);
    replies = [JSON.stringify({ say: "It's four dollars a day for the whole package.", outcome: "open" })];
    expect((await processControllerTurn(sid, "How much is it?", DEFAULT_DEAL_CONFIG)).toolCalls).toContainEqual({ name: "show_payment_breakdown", args: { daily_rate: 4 } });
    replies = [JSON.stringify({ say: "Wonderful. Can I get your full legal name and mailing address?", outcome: "accepted" })];
    expect((await processControllerTurn(sid, "Yes, let's do it.", DEFAULT_DEAL_CONFIG)).toolCalls).toContainEqual({ name: "show_content", args: { item: "deal_summary" } });
  });
});

describe("a request to see something opens its panel right away", () => {
  it("only when they ask to see", async () => {
    const { screenCallsForRequest, turnScreenCalls } = await import("./customer-screen");
    expect(screenCallsForRequest("Can you show me what the warranty covers?")).toEqual([{ name: "show_content", args: { item: "warranty_terms" } }]);
    expect(screenCallsForRequest("Can you show me what's in the package?").map((c) => c.args.product)).toEqual(["vsc", "tire_wheel", "maintenance"]);
    expect(screenCallsForRequest("Can I see the tire part?")).toEqual([{ name: "show_pricing", args: { product: "tire_wheel" } }]);
    expect(screenCallsForRequest("What does the warranty cover?")).toEqual([]);
    expect(turnScreenCalls("Can I see the tire part?", "The tire and wheel cover handles potholes.")).toEqual([{ name: "show_pricing", args: { product: "tire_wheel" } }]);
  });
});

describe("the AI picks the panel, code checks it", () => {
  it("parses the show field (array or string), keeps only short strings", async () => {
    const { parseNativeReply } = await import("./native-engine");
    expect(parseNativeReply('{"say":"Look at the tires.","show":["tire_wheel"]}')?.show).toEqual(["tire_wheel"]);
    expect(parseNativeReply('{"say":"Look at the tires.","show":"tire_wheel"}')?.show).toEqual(["tire_wheel"]);
    expect(parseNativeReply('{"say":"Hi there.","show":[]}')?.show).toBeUndefined();
    expect(parseNativeReply('{"say":"Hi there.","show":[1,null]}')?.show).toBeUndefined();
    expect(parseNativeReply('{"say":"Hi there.","show":["none"]}')?.show).toBeUndefined();
  });

  it("accepts a pick on topic, drops one nobody is talking about or that doesn't exist", async () => {
    const { checkedScreenPicks } = await import("./customer-screen");
    const r = checkedScreenPicks(["tire_wheel", "gap", "slides"], "what about potholes?", "Tires and wheels are covered for five years.");
    expect(r.accepted).toEqual([{ name: "show_pricing", args: { product: "tire_wheel" } }]);
    expect(r.rejected).toEqual(["gap", "slides"]);
    // the customer's words count too
    expect(checkedScreenPicks(["gap"], "what if it gets totaled?", "Good question.").accepted).toHaveLength(1);
  });

  it("the AI's accepted pick goes last, so it stays on screen; keywords stay as backup", async () => {
    const { turnScreenCalls } = await import("./customer-screen");
    const say = "The factory warranty only covers defects, and tires and wheels aren't part of it.";
    const calls = turnScreenCalls("ok", say, ["tire_wheel"]);
    expect(calls.at(-1)).toEqual({ name: "show_pricing", args: { product: "tire_wheel" } });
    expect(calls).toContainEqual({ name: "show_content", args: { item: "warranty_terms" } });
    expect(new Set(calls.map((c) => JSON.stringify(c))).size).toBe(calls.length);
    // a rejected pick changes nothing
    expect(turnScreenCalls("ok", say, ["gap"])).toEqual(turnScreenCalls("ok", say));
  });

  it("the AI is told the panel ids", () => {
    for (const id of ["warranty", "costs", "bumper_to_bumper", "tire_wheel", "maintenance", "gap"]) expect(SCREEN_NOTE).toContain(`- ${id}:`);
    expect(SCREEN_NOTE).toContain('"show"');
  });
});

describe("a dealership's own slides (the presentation follows its process)", () => {
  const own = {
    slides: [
      { id: "welcome", kind: "info", title: "Why we protect every car", bullets: ["Texas heat is hard on cars"], topics: ["Texas heat", "climate"] },
      { id: "paint", kind: "product", title: "Paint Protection", subtitle: "Sun, scratches and bird droppings", bullets: ["5 years"], topics: ["paint", "scratches", "sun damage"] },
      { id: "theft", kind: "product", title: "Theft Protection", subtitle: "Etched VIN", topics: ["theft", "stolen"], optional: true },
      { kind: "price", title: "Your package" },
    ],
  };

  it("normalizes: unique ids, a summary added at the end, problems for a slide Max can't reach", async () => {
    const { normalizeScreen, screenProblems } = await import("./customer-screen");
    const s = normalizeScreen(own).slides!;
    expect(s.map((x) => x.id)).toEqual(["welcome", "paint", "theft", "price", "summary"]);
    expect(s.find((x) => x.id === "theft")!.optional).toBe(true);
    expect(screenProblems(own)).toEqual([]);
    expect(screenProblems({ slides: [{ kind: "product", title: "Paint" }] })[0]).toMatch(/needs at least one/);
    expect(screenProblems({ slides: [{ kind: "info", title: "Hi", topics: ["hi"] }] }).join(" ")).toMatch(/no product slide/);
    expect(screenProblems({ slides: [{ kind: "product", title: "Your car is 100% protected", topics: ["x"] }] }).join(" ")).toMatch(/blanket claim/);
  });

  it("Max is told this dealership's slides, not the default ones", async () => {
    const { presentationFor, screenNote } = await import("./customer-screen");
    const note = screenNote(presentationFor(own, "Mazda"));
    expect(note).toContain("- paint: Paint Protection (Sun, scratches and bird droppings), a product in the package");
    expect(note).toContain("- theft: Theft Protection (Etched VIN), an optional product");
    expect(note).not.toContain("- tire_wheel:");
    expect(note).not.toMatch(/- price:/);
  });

  it("their words open their slides; picks are checked against them", async () => {
    const { presentationFor, turnScreenCalls, checkedScreenPicks, screenCallsForRequest } = await import("./customer-screen");
    const slides = presentationFor(own, "Mazda");
    expect(turnScreenCalls("ok", "The paint protection covers sun damage for five years.", [], slides)).toEqual([{ name: "show_slide", args: { id: "paint" } }]);
    // tires aren't in this presentation: nothing opens
    expect(turnScreenCalls("ok", "The tire and wheel cover handles potholes.", [], slides)).toEqual([]);
    expect(checkedScreenPicks(["theft", "paint", "tire_wheel"], "what if it's stolen?", "Good question.", slides)).toEqual({
      accepted: [{ name: "show_slide", args: { id: "theft" } }],
      rejected: ["paint", "tire_wheel"],
    });
    // "the package" opens the products in it (not the optional one)
    expect(screenCallsForRequest("Can you show me the package?", slides)).toEqual([{ name: "show_slide", args: { id: "paint" } }]);
  });

  it("Max is given what each slide shows, and may say it; a product pick counts when the package is asked about", async () => {
    const { presentationFor, screenNote, slidesText, checkedScreenPicks } = await import("./customer-screen");
    const slides = presentationFor(own, "Mazda");
    expect(screenNote(slides)).toContain("Paint Protection (Sun, scratches and bird droppings), a product in the package. It shows: 5 years");
    expect(slidesText(slides)).toContain("Etched VIN");
    expect(checkedScreenPicks(["paint", "theft"], "Can you show me what's in the package?", "Sure, it's on your screen now.", slides).accepted).toEqual([{ name: "show_slide", args: { id: "paint" } }]);
  });

  it("the call app's cards still come from slides with today's ids", async () => {
    const { screenFor } = await import("./customer-screen");
    const s = screenFor({ slides: [{ id: "tire_wheel", kind: "product", title: "Tires, 7 years", topics: ["tires"] }] }, "Mazda");
    expect(s.cards.find((c) => c.key === "tire_wheel")!.title).toBe("Tires, 7 years");
    expect(s.warranty.items.length).toBe(2);
  });

  it("in a call: the engine shows the dealership's slide when Max talks about it", async () => {
    const ENV = { ...process.env };
    process.env.MAX_MODE = "native";
    process.env.OPENAI_API_KEY = "k";
    const reply = { say: "Paint protection keeps the finish safe from sun damage and scratches.", show: ["paint"], outcome: "open" };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }), { status: 200 })));
    try {
      const sid = `slides_${Math.random().toString(36).slice(2)}`;
      resetCallState(sid);
      const cfg = { ...DEFAULT_DEAL_CONFIG, agent: { screen: own } } as unknown as typeof DEFAULT_DEAL_CONFIG;
      const st = getOrCreateCallState(sid, cfg);
      st.free_disclosure_given = true;
      st.step0_completed = true;
      st.current_beat = 1;
      st.native_replies = 3;
      const d = await processControllerTurn(sid, "What about the paint?", cfg);
      expect(d.toolCalls).toEqual([{ name: "show_slide", args: { id: "paint" } }]);
    } finally {
      process.env = { ...ENV };
      vi.unstubAllGlobals();
    }
  });
});
