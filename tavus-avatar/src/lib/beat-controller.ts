import { DEFAULT_DEAL_CONFIG, type DealConfig } from "./deal-config";
import {
  shouldAskAI,
  understandWithAI,
  isAIFirstEnabled,
  meaningToClassification,
  MEANINGS,
  COVERAGE_TOPIC_GROUPS,
  type Meaning,
} from "./ai-understanding";
import { shouldSpeakWithAI, speakWithAI, isAISpeechEnabled, factsFor } from "./ai-speech";
import { understandAndSpeak, type ReplyOption } from "./ai-reply";
import { withoutExtraLLM, extraLLMAllowed, isQuietRun } from "./llm-context";
import {
  isFreeAIEnabled,
  dailyPrices as dailyPricesIn,
  buildFreeSystemPrompt,
  runFreeTurn,
  callStateNote,
  PRICE_BEAT,
  LAST_BEAT,
  type ChatMessage,
} from "./free-ai";
import { factoryWarranty } from "./factory-warranty";
import { checkedScreenPicks, presentationFor, slidesText, turnScreenCalls } from "./customer-screen";
import {
  isNativeEnabled,
  isNativePushback,
  saysYesTo,
  ASKS_PRICE,
  primeNativePrompt,
  disclosureLine,
  agentSettings,
  agentText,
  buildNativeSystemPrompt,
  runNativeTurn,
  nativeStateNote,
  neutralLine,
  saysDisclosureVerbatim,
  settleOutcome,
} from "./native-engine";
import { approvedFacts } from "./grounded-answer";
import { DEFAULT_LADDER, floorOf, ladderOf, namedDailyPrice, priceAtStage, samePrice, spokenDailyRates, spokenPrice, stageOfPrice } from "./price-ladder";
import {
  BEAT_TRANSITION_BRIDGES,
  UNKNOWN_QUESTION_VARIANTS,
  unitPriceLine,
  totalPriceLine,
  floorPriceLine,
  floorDecisionLine,
  firstConcessionLine,
  middleConcessionLine,
  floorConcessionLine,
} from "./max-lines";
import { BUILT_IN_BEATS, L, callDisclosure, contentFor, currentContent, scriptBeats, withCallContent, type CallContent } from "./call-content";
import { normalizeSpeech } from "./echo-guard";
import { answerFromKnowledgeBase, looksLikeQuestion } from "./grounded-answer";

export type { Beat } from "./call-content";
import type { Beat } from "./call-content";
import { llmTarget } from "./llm-stream";

/** The demo's built-in beats. A call reads its own (possibly a dealership's) with scriptBeats(). */
export const BEATS: Beat[] = BUILT_IN_BEATS;

export interface CallState {
  current_beat: number;
  delivered_beats: number[];
  last_spoken_text: string;
  no_count_in_a_row: number;
  negotiated_price_so_far: number | null;
  concession_stage?: number;
  step0_turns: number;
  step0_completed: boolean;
  dealConfig: DealConfig;
  is_stopped: boolean;
  price_defer_count?: number;
  /** consecutive questions the knowledge base could not answer */
  ungrounded_count?: number;
  /** customer already said yes to a finalize question, so Beat 24 must not ask again */
  finalize_confirmed?: boolean;
  /** coverages the customer named at Beat 23 ("which two do you see the most value in?") */
  chosen_coverages?: string[];
  /** coverages the customer asked to drop at Beat 23 (logged only; never repriced) */
  excluded_coverages?: string[];
  /** the last question Max asked, so interjections can re-ask what is actually pending */
  last_question?: string;
  /** the beat that question was asked at (a question from an earlier beat is no longer pending) */
  last_question_beat?: number;
  /**
   * Max's last reply was not heard (cut early or dropped as stale): the state was rolled back to
   * before that turn. A bare "yes" resumes this text instead of answering a question nobody heard.
   */
  interrupted?: { remaining: string; after: DeliveryPointer; toolCalls: ControllerDecision["toolCalls"] };
  /** full text of the last line re-spoken from its first sentence (a line restarts from the top once at most) */
  restarted_text?: string;
  /** The customer asked to pause ("hold on", "I changed my mind") at this beat on the last turn */
  paused_beat?: number;
  /** Step 0: the last reply was the "I'm listening" pause line */
  step0_paused?: boolean;
  /** How many times each reply was said this call (normalized text), for varyRepeat */
  said_counts?: Record<string, number>;
  /** Replies in a row that did not move the call on, at `miss_beat` (see processControllerTurn) */
  miss_count?: number;
  miss_beat?: number;
  /** After the $3 floor: the customer was asked to choose between $3/day and the factory warranty */
  floor_decision_asked?: boolean;
  /** The customer declined the protection package */
  package_declined?: boolean;
  /** How many times the customer said they were confused at `confusion_beat` */
  confusion_count?: number;
  confusion_beat?: number;
  /** Step 0: a bare filler ("hmm") already got the check-in re-asked once */
  step0_filler_reasked?: boolean;
  /** Max has already said who he is (identity answer), so the Beat 1 transition skips the intro */
  max_introduced?: boolean;
  /** the customer said the vehicle on file is wrong: every line says "your new vehicle" instead */
  vehicle_disputed?: boolean;
  /** how many times the customer has corrected the vehicle (each reply differs) */
  vehicle_corrections?: number;
  /** consecutive Beat 25 replies that were not a name and address */
  verify_misses?: number;
  /** Beat 25 closed without the details: never claim the paperwork was finalized */
  verification_deferred?: boolean;
  last_check_in_tag?: string;
  /** the last few exchanges, as context for AI-first understanding */
  recent_turns?: Array<{ customer: string; max: string }>;
  /**
   * AI speech (MAX_SPEECH=ai): last_spoken_text stays the approved line, so every rule that looks at
   * "what Max just said" works as before; `said` is the AI's wording of that line, actually spoken
   */
  last_said?: { script: string; said: string };
  /** Free AI (MAX_MODE=free): the conversation as the AI sees it, Max = assistant */
  free_history?: ChatMessage[];
  /** Free AI: the lowest daily price Max has offered (the guard allows one step below it) */
  free_lowest_offer?: number | null;
  /** Free AI: the recording disclosure has been said word for word */
  free_disclosure_given?: boolean;
  /** Native engine: how many times the customer has refused (shown to the AI; it decides what to do) */
  native_refusals?: number;
  /** Native engine: Max replies so far (code adds the disclosure if it is still missing on the second) */
  native_replies?: number;
  /** Native engine: the daily price Max last offered, until the customer says yes to it */
  native_offer_pending?: number | null;
  is_impatient_flow?: boolean;
  sentence_index?: number;
  total_sentences?: number;
}

export function splitIntoSentences(text: string): string[] {
  const clean = text.replace(/[""]/g, '"').trim();
  const raw = clean.match(/[^.!?]+[.!?]+(\s+|$)|[^.!?]+$/g) || [clean];
  return raw.map((s) => s.trim()).filter((s) => s.length > 0);
}

export function getBeatCheckInQuestion(beat: Beat): string {
  if (beat.check_in) {
    const ci = beat.check_in.trim();
    const capitalized = ci.charAt(0).toUpperCase() + ci.slice(1);
    return capitalized.endsWith("?") ? capitalized : `${capitalized}?`;
  }
  switch (beat.id) {
    case 1:
      return "Is that okay with you?";
    case 2:
      return "Did you get a chance to take it for a test drive?";
    case 3:
      return "Did the salesperson do the walkaround with you?";
    case 4:
      return "Did the salesperson go over the warranty with you?";
    case 22:
      return "Does that work for you?";
    default:
      return "Does that make sense?";
  }
}

export const BEAT_RECAPS: Record<number, string> = {
  6: "As a quick recap, your {{vehicle_make}} comes with the five-year sixty thousand mile base warranty and ten-year one hundred thousand mile powertrain coverage.",
  7: "Just to recap, the factory warranty covers factory defects only.",
  8: "As a quick recap, wear and tear from climate, roads, and driving causes ninety-five percent of breakdowns.",
  9: "As a recap, potholes and road hazards cause severe wear on tires, rims, and sensors.",
  10: "As a recap, wear and tear causes ninety-five percent of all mechanical breakdowns.",
  11: "To recap, diagnosis is always the mandatory first step before manufacturer warranty steps in.",
  12: "To recap, the manufacturer only covers factory defects, while wear and tear is out-of-pocket.",
  13: "To recap, major parts like an engine or transmission can cost seven to eight thousand dollars.",
  14: "To recap, dashboard sensors and electronics can cost thousands of dollars to replace.",
  15: "To recap, service labor can add ten to fifteen hours of expense to any major repair.",
  16: "As a quick recap, the wrap gives you ten years and one hundred thousand miles of bumper-to-bumper protection with zero deductible.",
  17: "As a quick recap, the tire and wheel package covers your tires and wheels for five full years with zero out-of-pocket costs.",
  18: "To recap, the five-year maintenance package covers your synthetic oil changes, filters, and tire rotations.",
  19: "To recap, with full protection, fuel is your only ongoing out-of-pocket expense.",
  20: "To recap, you get ten-year one hundred thousand mile bumper-to-bumper coverage with zero deductible.",
  21: "To recap, you get the five-year tire and wheel protection and five-year maintenance package.",
};
/** Beats with a built-in recap: a dealership that rewords one must give its own (call-content.ts) */
export const RECAP_BEATS = Object.keys(BEAT_RECAPS).map(Number);

/** The recap for a beat: Beat 22 carries the current price; others the dealership's or the built-in one */
function recapFor(beatId: number, dealConfig: DealConfig): string | undefined {
  if (beatId === 22) return priceRecap(dealConfig);
  const recap = currentContent().recaps[String(beatId)] ?? BEAT_RECAPS[beatId];
  return recap === undefined ? undefined : fillPlaceholders(recap, dealConfig);
}

/** Beat 22's recap carries the price, so it is built from the call's current offer */
export function priceRecap(dealConfig: DealConfig): string {
  return `That full vehicle protection package is just ${dealConfig.per_day_price} a day.`;
}

export type ClassifierIntent =
  | "agree"
  | "no"
  | "question_in_script"
  | "question_out_of_script"
  | "price_ask"
  | "negotiate_price"
  | "garbled"
  | "avatar_echo"
  | "repeat_request"
  | "restart_request"
  | "human_request"
  | "hang_up"
  | "ai_question"
  | "tech_check_ack"
  | "pause_request"
  | "overwhelmed"
  | "compliment"
  | "identity_question"
  | "greeting_check"
  | "customer_frustrated"
  | "customer_anxious"
  | "spouse_objection"
  | "insurance_question"
  | "cancellation_question"
  | "vehicle_discrepancy"
  | "manufacturer_vs_dealer"
  | "sales_question"
  | "call_purpose"
  | "language_request"
  | "why_asking"
  | "number_clarification"
  | "classifier_timeout"
  | "provided_details"
  | "pressure_objection"
  | "role_confusion"
  | "confusion"
  | "early_price_objection"
  /** AI-first understanding: a story or remark at a question beat, acknowledged and re-asked */
  | "acknowledge"
  /** Not a classifier result: Max moved on after three misses in a row (handleMisses) */
  | "move_on"
  | "resume_interrupted"
  | "other";

export interface ClassificationResult {
  intent: ClassifierIntent;
  topic_beat_ids: number[];
  /** the remote LLM classifier was called (rules alone could not classify) */
  usedLLM?: boolean;
  /** the remote classifier hit LLM_CLASSIFIER_TIMEOUT_MS */
  timedOut?: boolean;
  /** AI-first understanding (MAX_UNDERSTANDING=ai): who decided, the AI or the rules */
  source?: "rules" | "ai";
  /** what the AI understood and why, or why its answer was not used */
  aiReason?: string;
}

/** Per-turn latency breakdown, logged by the client and shown in the Inspector. */
export interface TurnMetrics {
  classifierMs: number;
  /** any remote LLM call this turn: the classifier or a knowledge-base rewrite */
  usedLLM: boolean;
  classifierTimedOut: boolean;
  /** AI-first understanding: who decided this turn's meaning, and the AI's reason */
  understanding?: "rules" | "ai";
  aiReason?: string;
  /** AI speech (MAX_SPEECH=ai): who worded the reply, why the approved line was kept, and the time */
  speech?: "ai" | "script";
  speechReason?: string;
  speechMs?: number;
  /** Free AI (MAX_MODE=free): who ran this turn, why the script took over, AI time and attempts */
  mode?: "free" | "script" | "native" | "neutral";
  freeReason?: string;
  freeMs?: number;
  freeAttempts?: number;
  /** Option C in one AI call: understanding and wording together (ms of that call, and planning) */
  combined?: boolean;
  planMs?: number;
}

/** The words Max actually said last: the AI's wording when it was used, else the approved line */
export function lastSaid(state: CallState): string {
  return state.last_said && state.last_said.script === state.last_spoken_text ? state.last_said.said : state.last_spoken_text;
}

export interface ControllerDecision {
  textToSpeak: string;
  beatId: number;
  beatType: "wait" | "continue" | "stop";
  toolCalls: Array<{ name: string; args: Record<string, any> }>;
  state: CallState;
  intent: ClassifierIntent | "step0" | "greeting" | "free" | "native";
  isScriptComplete?: boolean;
  /** Streaming: the first sentences already sent for speaking; textToSpeak always starts with them */
  earlyText?: string;
  metrics?: TurnMetrics & { controllerMs: number; intent: string; beatBefore: number; beatAfter: number };
}

// In-memory session state store for controller turns persisted across Next.js dev reloads
const globalForBeatController = globalThis as unknown as {
  activeStates?: Map<string, CallState>;
};
export const activeStates =
  globalForBeatController.activeStates ?? new Map<string, CallState>();
if (process.env.NODE_ENV !== "production") {
  globalForBeatController.activeStates = activeStates;
}

// -----------------------------------------------------------------------------
// TWO-PHASE TURNS (live calls): a turn's state change only counts once the client confirms Max's
// reply was delivered. Until then the pre-turn state is kept so it can be rolled back.
// -----------------------------------------------------------------------------
export interface PendingCommit {
  turnId: number;
  before: CallState;
  after: CallState;
  text: string;
  toolCalls: ControllerDecision["toolCalls"];
}
const globalForCommits = globalThis as unknown as { pendingCommits?: Map<string, PendingCommit> };
export const pendingCommits = globalForCommits.pendingCommits ?? new Map<string, PendingCommit>();
if (process.env.NODE_ENV !== "production") globalForCommits.pendingCommits = pendingCommits;

// Max must have said this much of a reply for it to count as heard
export const DELIVERED_FRACTION = 0.8;

const cloneState = (s: CallState): CallState => JSON.parse(JSON.stringify(s));

/**
 * What a rollback may undo: where Max is in the script. Never the customer's progress (Step 0
 * turns, price and concessions, coverages, answers, facts): live call ba0dad23 restored the whole
 * state on every cut, reset step0_turns each turn and looped the opener six times.
 */
export interface DeliveryPointer {
  current_beat: number;
  delivered_beats: number[];
  sentence_index?: number;
}
const pointerOf = (s: CallState): DeliveryPointer => ({
  current_beat: s.current_beat,
  delivered_beats: [...s.delivered_beats],
  sentence_index: s.sentence_index,
});
function applyPointer(target: CallState, p: DeliveryPointer): void {
  target.current_beat = p.current_beat;
  target.delivered_beats = [...p.delivered_beats];
  target.sentence_index = p.sentence_index;
}

/**
 * A live customer turn. Like processControllerTurn, but (1) remembers the pre-turn state under
 * turnId until commitTurn() confirms delivery, and (2) if the previous reply was not heard, a bare
 * confirmation resumes it from the sentence where Max was cut.
 */
/**
 * Everything a call does runs inside its content (script, lines, knowledge base), pinned at its start.
 * A call created here without a dealership script uses the built-in content.
 */
function inCall<T>(sessionId: string, dealConfig: DealConfig, fn: () => T): T {
  const state = activeStates.get(sessionId);
  return withCallContent(contentFor(state?.dealConfig ?? dealConfig, RECAP_BEATS), fn);
}

export async function processClientTurn(
  sessionId: string,
  customerTranscript: string,
  turnId: number,
  dealConfig = DEFAULT_DEAL_CONFIG,
  opts: TurnOptions = {}
): Promise<ControllerDecision> {
  return inCall(sessionId, dealConfig, () => processClientTurnIn(sessionId, customerTranscript, turnId, dealConfig, opts));
}

async function processClientTurnIn(
  sessionId: string,
  customerTranscript: string,
  turnId: number,
  dealConfig: DealConfig,
  opts: TurnOptions
): Promise<ControllerDecision> {
  const state = getOrCreateCallState(sessionId, dealConfig);
  // A new turn implies the previous reply was not rolled back in time: keep it
  pendingCommits.delete(sessionId);

  const pending = state.interrupted;
  if (pending) {
    state.interrupted = undefined;
    const reply = customerTranscript.toLowerCase().replace(/[^a-z0-9 ]/g, " ").trim();
    if (isBareAck(reply)) {
      // "yeah" after an unheard line: say the rest of it, never treat it as an answer to it
      const t0 = Date.now();
      const beatBefore = state.current_beat;
      const rolledBackState = cloneState(state);
      applyPointer(state, pending.after);
      const resumeText = scrubDisputedVehicle(pending.remaining, state);
      state.last_spoken_text = resumeText;
      const beat = scriptBeats().find((b) => b.id === state.current_beat);
      const decision: ControllerDecision = {
        textToSpeak: resumeText,
        beatId: state.current_beat,
        beatType: beat?.type ?? "wait",
        toolCalls: pending.toolCalls,
        state,
        intent: "resume_interrupted",
        isScriptComplete: state.is_stopped,
      };
      decision.metrics = {
        classifierMs: 0,
        usedLLM: false,
        classifierTimedOut: false,
        controllerMs: Date.now() - t0,
        intent: decision.intent,
        beatBefore,
        beatAfter: decision.beatId,
      };
      pendingCommits.set(sessionId, { turnId, before: rolledBackState, after: cloneState(state), text: pending.remaining, toolCalls: pending.toolCalls });
      return decision;
    }
    // Anything else is answered against the rolled-back state (the question they did hear)
  }

  const before = cloneState(state);
  const decision = await processControllerTurn(sessionId, customerTranscript, dealConfig, undefined, opts);
  pendingCommits.set(sessionId, { turnId, before, after: cloneState(state), text: decision.textToSpeak, toolCalls: decision.toolCalls });
  return decision;
}

/**
 * The client reports whether the reply for turnId was heard. Not delivered (dropped as stale, or
 * cut before DELIVERED_FRACTION): roll back to the pre-turn state and remember where to resume.
 */
export function commitTurn(
  sessionId: string,
  turnId: number,
  delivered: boolean,
  spokenFraction = 0
): { rolledBack: boolean; reason?: string } {
  return inCall(sessionId, DEFAULT_DEAL_CONFIG, () => commitTurnIn(sessionId, turnId, delivered, spokenFraction));
}

function commitTurnIn(sessionId: string, turnId: number, delivered: boolean, spokenFraction: number): { rolledBack: boolean; reason?: string } {
  const pending = pendingCommits.get(sessionId);
  if (!pending || pending.turnId !== turnId) return { rolledBack: false, reason: "not_the_latest_turn" };
  pendingCommits.delete(sessionId);
  // The client decides delivery (finished naturally, or cut after DELIVERED_FRACTION of the line)
  if (delivered) return { rolledBack: false };
  const state = activeStates.get(sessionId);
  if (!state) return { rolledBack: false, reason: "no_session" };

  const sentences = splitIntoSentences(pending.text);
  // Resume at the sentence that was cut (sentences fully heard are not repeated)
  const cutAt = Math.min(Math.max(0, sentences.length - 1), Math.floor(spokenFraction * sentences.length));
  const closingQuestion = [...sentences].reverse().find((x) => x.includes("?")) ?? sentences[sentences.length - 1] ?? "";
  let remaining = sentences.slice(cutAt).join(" ") || pending.text;
  // Step 0 opener cut after its first sentence: just ask its question, never the rest of the speech
  const inStep0 = !pending.before.step0_completed;
  if (inStep0 && cutAt >= 1 && closingQuestion) remaining = closingQuestion;
  // A line restarts from the top at most once; a second restart is only its question
  if (cutAt === 0) {
    if (state.restarted_text === pending.text && closingQuestion) remaining = closingQuestion;
    else state.restarted_text = pending.text;
  }
  // Only the delivery pointer goes back. Once Step 0 is done the pointer never returns to Step 0.
  const back = pointerOf(cloneState(pending.before));
  if (state.step0_completed && back.current_beat === 0) back.current_beat = state.current_beat;
  applyPointer(state, back);
  state.interrupted = { remaining, after: pointerOf(cloneState(pending.after)), toolCalls: pending.toolCalls };
  console.warn("[beat-controller] TURN_ROLLED_BACK", JSON.stringify({ sessionId, turnId, spokenFraction, beat: state.current_beat }));
  return { rolledBack: true };
}

/**
 * Something for Max to say when the line has gone quiet, without a customer turn:
 *  - "resume": the dead-man switch (no audio 4 s after the customer spoke). Resumes an unheard
 *    reply if one was rolled back, else re-asks the pending question.
 *  - "still_with_me": first 7 s customer silence at a wait beat.
 *  - "clarify": later silences.
 * Never advances the script except to re-apply a reply the customer is about to hear.
 */
export function repromptText(sessionId: string, kind: "resume" | "still_with_me" | "clarify"): string {
  return inCall(sessionId, DEFAULT_DEAL_CONFIG, () => repromptTextIn(sessionId, kind));
}

function repromptTextIn(sessionId: string, kind: "resume" | "still_with_me" | "clarify"): string {
  const state = getOrCreateCallState(sessionId);
  if (!state.step0_completed && !(kind === "resume" && state.interrupted)) {
    // Test calls: after "How has your experience been?" a silence re-asked "Can you hear and see me
    // alright?", two or three times in a row. Re-ask what Max last asked instead.
    const question = lastQuestionOf(state.last_spoken_text) || L.STEP_0_GREETING;
    const text = kind === "still_with_me" ? `${L.STILL_WITH_ME_LINE} ${question}` : question;
    state.last_spoken_text = text;
    return text;
  }
  if (kind === "resume" && state.interrupted) {
    const { remaining, after } = state.interrupted;
    state.interrupted = undefined;
    applyPointer(state, after);
    state.last_spoken_text = scrubDisputedVehicle(remaining, state);
    return state.last_spoken_text;
  }
  const text = kind === "clarify" ? L.CLARIFY_LINE : kind === "still_with_me" ? `${L.STILL_WITH_ME_LINE} ${pendingQuestion(state)}` : pendingQuestion(state);
  state.last_spoken_text = scrubDisputedVehicle(text, state);
  if (engineOf(state.dealConfig) !== "script") pushFree(state, "", state.last_spoken_text);
  return state.last_spoken_text;
}

export function getOrCreateCallState(sessionId: string, dealConfig = DEFAULT_DEAL_CONFIG): CallState {
  if (!activeStates.has(sessionId)) {
    // A dealership ladder sets the opening price; an invalid ladder or script throws here, before a word is said
    const opening = dealConfig.price_ladder ? spokenPrice(ladderOf(dealConfig)[0]) : dealConfig.per_day_price;
    const greeting = withCallContent(contentFor(dealConfig, RECAP_BEATS), () => L.STEP_0_GREETING);
    activeStates.set(sessionId, {
      current_beat: 0,
      delivered_beats: [],
      last_spoken_text: greeting,
      no_count_in_a_row: 0,
      negotiated_price_so_far: null,
      concession_stage: 1,
      step0_turns: 0,
      step0_completed: false,
      dealConfig: { ...dealConfig, per_day_price: opening, ...(dealConfig.price_ladder ? { price_ladder: [...dealConfig.price_ladder] } : {}) },
      is_stopped: false,
      price_defer_count: 0,
      last_check_in_tag: "",
      is_impatient_flow: false,
    });
  }
  return activeStates.get(sessionId)!;
}

export function resetCallState(sessionId: string): void {
  activeStates.delete(sessionId);
}

// Render raw beat text with placeholders replaced by deal variables
/**
 * Beat 6's approved text says "Mazda is like any other manufacturer" and gives Hyundai's figures
 * (5 yr / 60k basic, 10 yr / 100k powertrain), so a Mazda buyer heard the wrong warranty. The brand
 * and the two figures now come from the deal's make and TXM's brand table (factory-warranty.ts);
 * every other word stays as approved. A make the table has no single figure for keeps the approved text.
 */
export function renderFactoryWarranty(text: string, make: string | undefined): string {
  const w = factoryWarranty(make);
  if (!w || !make) {
    console.warn(JSON.stringify({ event: "factory_warranty_unknown", make: make ?? null }));
    return text;
  }
  return text
    .replace("Mazda is like any other manufacturer", `${make.trim()} is like any other manufacturer`)
    .replace("five years sixty thousand mile Base limited warranty", `${w.basic} Base limited warranty`)
    .replace("ten years hundred thousand mile powertrain", `${w.powertrain} powertrain`);
}

export function renderBeatText(beat: Beat, dealConfig: DealConfig, state?: CallState): string {
  let rendered = beat.id === 6 ? renderFactoryWarranty(beat.text, dealConfig.vehicle_make) : beat.text;
  if (beat.id === 24) {
    const yearMakeModel = `${dealConfig.vehicle_year} ${dealConfig.vehicle_make} ${dealConfig.vehicle_model}`.trim();
    const chosen = state?.chosen_coverages ?? [];
    if (chosen.length > 0 && chosen.length < COVERAGES.length) {
      // Customer named only some coverages: repeat back their choice, never claim "full", same price
      rendered = L.CHOSEN_COVERAGE_CONFIRM_LINE.replace("{{coverages}}", chosen.join(" and the "))
        .replace("{{price}}", dealConfig.per_day_price)
        .replace("{{vehicle}}", yearMakeModel);
    } else {
      rendered = `"Great, so to confirm, we're moving forward with full vehicle protection for ${dealConfig.per_day_price} a day on your ${yearMakeModel}."`;
    }
  } else {
    rendered = fillPlaceholders(rendered, dealConfig);
  }
  return rendered;
}

/** {{vehicle_year}}, {{vehicle_make}}, {{vehicle_model}}, {{per_day_price}} from the deal */
export function fillPlaceholders(text: string, dealConfig: DealConfig): string {
  return text
    .replace(/\{\{vehicle_year\}\}/g, dealConfig.vehicle_year)
    .replace(/\{\{vehicle_make\}\}/g, dealConfig.vehicle_make)
    .replace(/\{\{vehicle_model\}\}/g, dealConfig.vehicle_model)
    .replace(/\{\{per_day_price\}\}/g, dealConfig.per_day_price);
}

// Polish speech text with natural sentence boundaries, prosody pauses, and clean phonetic cadence
export function formatSpeechText(text: string): string {
  // Convert adjacent quotes into clean sentence boundaries with breathing room
  let clean = text.replace(/([.?!])\s*"\s*"([A-Za-z])/g, "$1 $2");
  clean = clean.replace(/([^.?!])\s*"\s*"([A-Za-z])/g, "$1. $2");
  clean = clean.replace(/^["'\s]+|["'\s]+$/g, "");
  clean = clean.replace(/"\s*"/g, ". ");

  // Spacing around punctuation
  clean = clean.replace(/\s+,\s*/g, ", ");
  clean = clean.replace(/\s+\.\s*/g, ". ");
  clean = clean.replace(/\s+/g, " ");

  // Prosody & Phonetic Polish:
  // Convert all-caps shouting words into natural executive speech
  clean = clean.replace(/\bWARE AND TEAR\b/g, "wear and tear");
  clean = clean.replace(/\bCLIMATE, ROAD CONDITION AND DRIVING HABIT specially here in texas\b/g, "climate, road conditions, and driving habits... especially here in Texas.");
  clean = clean.replace(/\bCLIMATE:\s*/g, "Climate... ");
  clean = clean.replace(/\bROAD CONDITION\b/g, "Road conditions");
  clean = clean.replace(/\bDRIVING HABITS\b/g, "Driving habits");
  clean = clean.replace(/\bDRIVING HABIT\b/g, "driving habits");

  // Fix awkward script typos so HeyGen TTS speaks fluent, confident English
  clean = clean.replace(/\bfutures and builts and whistles\b/gi, "features, bells, and whistles");
  clean = clean.replace(/\busuilaly\b/gi, "usually");
  clean = clean.replace(/\bware an tear\b/gi, "wear and tear");
  clean = clean.replace(/\bmis design or mis built or mis installed\b/gi, "misdesigned, misbuilt, or misinstalled");
  clean = clean.replace(/\bsecond of is\b/gi, "second warranty is");

  // Spoken Numbers & Pronunciation Formatting (STRICT TTS RULE from wordtoword.md)
  clean = clean.replace(/\b95\s*%/g, "ninety-five percent");
  clean = clean.replace(/\b110\s*degrees?\b/gi, "one hundred ten degrees");
  clean = clean.replace(/\b110\b/g, "one hundred ten");
  clean = clean.replace(/\b3\s*years\b/gi, "three years");
  clean = clean.replace(/\b4\s*years\b/gi, "four years");
  clean = clean.replace(/\b5-years?\b|\b5\s*years?\b/gi, "five years");
  clean = clean.replace(/\b7\s*years\b/gi, "seven years");
  clean = clean.replace(/\b10-years?\b|\b10\s*years?\b/gi, "ten years");
  clean = clean.replace(/\b36,000\b/g, "thirty-six thousand");
  clean = clean.replace(/\b60,000\b/g, "sixty thousand");
  clean = clean.replace(/\b100\s*percent\b/gi, "one hundred percent");
  clean = clean.replace(/\b100,000\b/g, "one hundred thousand");
  clean = clean.replace(/\b100\b/g, "one hundred");
  clean = clean.replace(/\b2\s*different\s*warrant(?:y|ies)\b/gi, "two different warranties");
  clean = clean.replace(/\b3\s*reasons?\b/gi, "three reasons");
  clean = clean.replace(/\b2\s*sets\b/gi, "two sets");
  clean = clean.replace(/\b8\s*tiers\b/gi, "eight tires");
  clean = clean.replace(/\b8\s*of\s*those\b/gi, "eight of those");
  clean = clean.replace(/\b10\s*hours\s*(and\s*15\s*hours)?\b/gi, "ten hours and fifteen hours");
  clean = clean.replace(/\b15\s*hours\b/gi, "fifteen hours");
  clean = clean.replace(/\b4\s*thousand\b/gi, "four thousand");
  clean = clean.replace(/\b7\s*thousand\b/gi, "seven thousand");
  clean = clean.replace(/\b6\s*thousand\b/gi, "six thousand");
  clean = clean.replace(/\b29\s*dollar\b/gi, "twenty-nine dollars");
  clean = clean.replace(/\b8\s*dollars\b/gi, "eight dollars");
  clean = clean.replace(/\b4\s*dollars\b/gi, "four dollars");
  // Daily rates in figures ("$3.50", "$4") are said in words; larger amounts ($7,000) stay as written
  clean = clean.replace(/\$(\d{1,2})(?:\.(\d{2}))?(?![\d,])/g, (_m, d: string, c?: string) => spokenPrice(Number(d) + (c ? Number(c) / 100 : 0)));
  clean = clean.replace(/\bhundred thirty dollar per hour up to hundred sixty dollar per hour\b/gi, "one hundred thirty to one hundred sixty dollars per hour");
  clean = clean.replace(/\bpage number 4\b/gi, "page number four");

  return clean.trim();
}

// Formats full utterance for a beat: beat text + check-in line with natural conversational pause
export function getFullBeatUtterance(beat: Beat, dealConfig: DealConfig, state?: CallState): string {
  const rendered = renderBeatText(beat, dealConfig, state);
  const cleanBody = formatSpeechText(rendered);
  if (beat.check_in) {
    // If customer is in an impatient flow, suppress interrogation tags
    if (state?.is_impatient_flow) {
      return cleanBody;
    }
    const cleanCheckIn = formatSpeechText(beat.check_in);
    // Suppress repeating the exact same tag consecutively
    if (state?.last_check_in_tag && state.last_check_in_tag.toLowerCase() === cleanCheckIn.toLowerCase()) {
      return cleanBody;
    }
    if (state) {
      state.last_check_in_tag = cleanCheckIn;
    }
    // Ellipsis introduces a human 250ms conversational pause before the check-in question
    return `${cleanBody}... ${cleanCheckIn}`;
  }
  return cleanBody;
}

// Map beat numbers to their UI canvas tools
export function getBeatToolCalls(beatId: number, ladder: readonly number[] = DEFAULT_LADDER): Array<{ name: string; args: Record<string, any> }> {
  switch (beatId) {
    case 6:
      return [{ name: "show_content", args: { item: "warranty_terms" } }];
    case 11:
      return [{ name: "show_content", args: { item: "cost_breakdown" } }];
    case 16:
      return [
        { name: "draw_grid_outline", args: {} },
        { name: "show_pricing", args: { product: "vsc" } },
      ];
    case 17:
      return [{ name: "show_pricing", args: { product: "tire_wheel" } }];
    case 18:
      return [{ name: "show_pricing", args: { product: "maintenance" } }];
    case 20:
      return [{ name: "show_pricing", args: { product: "gap" } }];
    case 22:
    case 23:
      return [{ name: "show_payment_breakdown", args: { daily_rate: ladder[0] } }];
    case 24:
      return [{ name: "show_content", args: { item: "deal_summary" } }];
    default:
      return [];
  }
}

// Hook called when script reaches end of all beats
export function onScriptComplete(state: CallState): void {
  console.log(`[beat-controller] onScriptComplete() reached for session. Handoff line spoken.`);
  state.is_stopped = true;
}

/**
 * Detects whether an incoming customer transcript is actually an acoustic echo
 * of Max's voice leaking through laptop speakers into the microphone.
 */
export function isAvatarScriptEcho(transcript: string): boolean {
  // Normalized like Max's own text ("all right" = "alright", "ok" = "okay", numbers as words)
  const norm = normalizeSpeech(transcript);
  if (!norm) return false;

  // Never treat customer questions or natural conversation as acoustic echo
  const conversationalLeadIns = [
    "what", "why", "how", "who", "when", "where", "is", "can", "could",
    "would", "does", "do", "did", "tell", "explain", "fine", "honestly",
    "stop", "wait", "hold", "look", "listen", "repair", "actually", "cost", "price"
  ];
  if (conversationalLeadIns.some((cp) => norm.startsWith(cp) || norm.includes(` ${cp} `))) {
    return false;
  }

  const echoPhrases = [
    "great to connect with you",
    "congratulations on your",
    "thank you for buying with us today",
    "handling your paperwork today",
    "how has your experience been with our team",
    "transaction is recorded audio and video",
    "required by the law to go over everything",
    "before you sign any paperwork",
    "make sure you understand first okay",
    "agreed to buy a new",
    "chance to drive the vehicle that you are buying",
    "walkaround and showed you all the features",
    "bells and whistles in the car",
    "what s your understanding of the warranty",
    "whats your understanding of the warranty",
    "warranty that comes with the vehicle",
    "more information about the warranty i need to go over",
    "base limited warranty",
    "power train which is referring to the engine",
    "defect only stated in the manual book",
    "misdesign misbuilt or misinstalled",
    "climate road condition and driving habit",
    "climate can go over 110",
    "driving habits the way i drive the way you drive",
    "diagnose the vehicle to find out what is the problem",
    "reserve the right to determine if the break down",
    "engine by itself can cost up to seven thousand",
    "luck of the draw could cost anywhere",
    "sorry i didn t catch",
    "sorry i didn't catch",
    "allow me to go over it really quick to make sure",
    "those purchase terms are locked in on your primary",
    "i have full authority to handle your paperwork",
    "everything on your paperwork is all set and finalized",
    "a day is our absolute hard floor",
    "i'm an ai finance assistant",
    "take all the time you need i'm right here",
    "i'm max your digital finance manager today",
    "true blanket cover warranty around the vehicle"
  ];

  return echoPhrases.some((phrase) => norm.includes(phrase));
}

// Beat 23 asks "Which two of those do you see the most value in?" about the three coverages Max
// presented. These map what the customer names to how Max repeats it back at Beat 24.
const COVERAGES: Array<{ label: string; words: RegExp }> = [
  { label: "bumper-to-bumper warranty", words: /\b(bumper|warranty|engine|transmission|mechanical|electronics?)\b/ },
  { label: "tire and wheel", words: /\b(tires?|wheels?|rims?)\b/ },
  { label: "maintenance", words: /\b(maintenance|oil|filters?|rotations?)\b/ },
];
const NAMES_ALL_COVERAGES = /\b(everything|all of (them|it)|all three|the whole (thing|package))\b/;
export function namedCoverages(norm: string): string[] {
  return COVERAGES.filter((c) => c.words.test(norm)).map((c) => c.label);
}
// "drop the tires and keep the rest", "I don't need the maintenance": a removal, not a choice
const EXCLUSION = /\b(drop|dropping|without|don t need|dont need|do not need|skip|remove|exclude|except|not the|no tires?|keep the rest|everything but)\b/;

// The last question in an utterance ("" if it asks nothing)
function lastQuestionOf(text: string): string {
  const parts = text.match(/[^.!?]+[.!?]*/g) ?? [];
  return (parts.filter((p) => p.includes("?")).at(-1) ?? "").trim();
}

// What Max is actually waiting on: the last question he asked at the current beat, else the beat's
// check-in. At Beat 23 the coverage question (or the keep re-ask) is re-asked in its canonical form.
function pendingQuestion(state: CallState): string {
  const askedHere = state.last_question_beat === state.current_beat ? state.last_question ?? "" : "";
  const last = askedHere || lastQuestionOf(state.last_spoken_text);
  if (state.current_beat === 23) {
    if (/would you like to keep/i.test(last)) return L.KEEP_COVERAGES_REASK_LINE;
    if (/which two|most important to you/i.test(last)) return "Which two of those do you see the most value in?";
  }
  if (askedHere) return askedHere;
  return getBeatCheckInQuestion(scriptBeats().find((b) => b.id === state.current_beat)!);
}

// "yes" / "ok" / "sure" (with fillers) does not answer "which two?"
const BARE_ACK = new Set("yes yeah yep yup ya ok okay sure alright fine right uh um mhm mm hm oh well so".split(" "));
function isBareAck(norm: string): boolean {
  const words = norm.split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every((w) => BARE_ACK.has(w));
}

// Beat 25 asks for full legal name, spelling and mailing address. A real answer has digits (street
// number, zip) or at least 4 content words; "yes", "sure" or "I just said yes. yes" is not one.
const VERIFY_FILLER = new Set(
  "yes yeah yep yup ok okay sure alright fine uh um hmm oh well so i just said already told you it its that is the a right correct good great sounds".split(" ")
);
export function isVerificationAnswer(transcript: string): boolean {
  if (/\d/.test(transcript)) return true;
  const words = transcript.toLowerCase().replace(/[^a-z ]/g, " ").split(/\s+/).filter(Boolean);
  return words.filter((w) => !VERIFY_FILLER.has(w)).length >= 4;
}

// Daily price the customer names in a counter-offer ("how about three fifty", "$3.25", "twenty a month"), or null
export function parseNamedDailyPrice(transcript: string, ladder: readonly number[] = DEFAULT_LADDER): number | null {
  return namedDailyPrice(transcript, ladder);
}

// "Say that again" / "what does that mean": a request to hear the current beat again, not a new
// question. Takes the normalized transcript (lower-case, punctuation replaced by spaces).
function isReExplainRequest(norm: string): boolean {
  return (
    norm.includes("repeat that") ||
    norm.includes("say that again") ||
    norm.includes("say again") ||
    norm.includes("what did you say") ||
    norm.includes("one more time") ||
    norm.includes("come again") ||
    norm.includes("what does that mean") ||
    norm.includes("what does this mean") ||
    norm.includes("what do you mean") ||
    norm.includes("explain that") ||
    norm.includes("explain this") ||
    norm.includes("don t understand") ||
    norm.includes("dont understand") ||
    norm.includes("do not understand")
  );
}

// Checking a number Max just said: "you mean seven thousand?", "so that's ten hours?",
// "did you say seventy hundred?". Takes the normalized transcript.
// Only an amount counts: digits, "hundred"/"thousand", or a number word next to a money or
// mileage word. A bare "four" ("covers all four?") is not a number being checked.
const NUMBER_WORD = /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fourty|fifty|sixty|seventy|eighty|ninety)\b/;
function mentionsAmount(norm: string): boolean {
  return (
    /\d/.test(norm) ||
    /\b(hundred|thousand|grand)\b/.test(norm) ||
    (NUMBER_WORD.test(norm) && /\b(dollars?|bucks|cents|miles?|percent)\b/.test(norm))
  );
}
function isNumberClarification(norm: string): boolean {
  return /\b(you mean|so that s|so thats|did you say)\b/.test(norm) && mentionsAmount(norm);
}

// Customer praising the vehicle ("beautiful car", "love it", "nice ride"). Takes the normalized transcript.
function isVehicleCompliment(norm: string): boolean {
  return (
    /\b(beautiful|gorgeous)\b/.test(norm) ||
    norm.includes("looks great") ||
    norm.includes("sweet car") ||
    norm.includes("awesome car") ||
    norm.includes("love this car") ||
    norm.includes("love the car") ||
    norm.includes("love it") ||
    norm.includes("beautiful car") ||
    norm.includes("great car") ||
    norm.includes("nice car") ||
    norm.includes("nice ride") ||
    norm.includes("sweet ride") ||
    norm.includes("drove like a dream") ||
    norm.includes("love the color") ||
    norm.includes("gorgeous car") ||
    norm.includes("amazing car") ||
    norm.includes("amazing vehicle") ||
    norm.includes("dream car")
  );
}

// Customer speaking, or asking to speak, a language other than English. Takes the normalized
// transcript, where accented letters have become spaces ("español" -> "espa ol").
function isOtherLanguage(norm: string): boolean {
  return (
    /\b(habla|hablar|hablas|puedo|espa ol|espanol|por favor|no entiendo|parlez|fran ais)\b/.test(norm) ||
    /\b(in|speak|talk|use) (spanish|french|vietnamese|chinese|mandarin|hindi|korean|portuguese|arabic|another language|a different language)\b/.test(norm)
  );
}

// -----------------------------------------------------------------------------
// VEHICLE CORRECTION (live call ba0dad23: "I agreed to buy an Audi, not the Mazda", ignored 4 times).
// The demo is wired to the deal's vehicle; the customer is always right about their own car.
// -----------------------------------------------------------------------------
const MAKES =
  "audi|bmw|mercedes|benz|maybach|porsche|lexus|toyota|honda|ford|kia|hyundai|nissan|chevy|chevrolet|tesla|subaru|volkswagen|vw|jeep|dodge|ram|gmc|cadillac|acura|infiniti|volvo|genesis|lincoln|buick|mitsubishi|mazda";

/** Names a make other than the one on file ("Are you listening? Audi!"). Takes the normalized transcript. */
function namesOtherMake(norm: string, dealConfig: DealConfig): boolean {
  const onFile = dealConfig.vehicle_make.toLowerCase();
  return [...norm.matchAll(new RegExp(`\\b(${MAKES})\\b`, "g"))].some((m) => m[1] !== onFile);
}

// A sentence about someone else's car ("my brother in law has a Toyota", "he owns a BMW"). A bare
// "brother" is how the live-call customer addressed Max, so only possessives and subjects count.
const THIRD_PARTY =
  /\b(my|his|her|their|our) (brother|sister|mother|father|mom|dad|wife|husband|son|daughter|uncle|aunt|cousin|friend|neighbou?r|coworker|boss|parents?|kids?)\b|\b(he|she|they|someone|somebody|everyone|everybody) (has|had|have|owns|owned|bought|drives|drove|got|gets)\b|\b(has|had|owns|owned|drives) (a|an)\b/;
// A first-person claim about buying THIS car ("I'm buying", "I was agreed to buy", "we bought")
const FIRST_PERSON_PURCHASE =
  /\b((i m|im|i am|i was|we re|we are|we were) (buying|getting|purchasing|picking up)|(i|we)( was| were)? (bought|agreed to buy|purchased|chose|picked|ordered))\b/;
// Weaker: "my car is an Audi", "it's an Audi" (only without someone else in the sentence)
const FIRST_PERSON_VEHICLE = /\b(my (car|vehicle|new car|new vehicle) is|it s an?|it is an?)\b/;

/**
 * "not a Mazda", "I agreed to buy an Audi", "wrong car", "I didn't buy a Mazda". A make named in a
 * sentence about someone else ("my brother in law has a Toyota") never counts. Takes the normalized transcript.
 */
export function isVehicleCorrection(norm: string, dealConfig: DealConfig = DEFAULT_DEAL_CONFIG): boolean {
  const n = ` ${norm.replace(/\b(uh|um|er|ah|like)\b/g, " ").replace(/\s+/g, " ").trim()} `;
  const onFile = dealConfig.vehicle_make.toLowerCase();
  if (/\b(wrong (car|vehicle)|not my (car|vehicle)|that s not my car|different (car|vehicle))\b/.test(n)) return true;
  const otherMake = namesOtherMake(n, dealConfig);
  if (otherMake && FIRST_PERSON_PURCHASE.test(n)) return true;
  if (THIRD_PARTY.test(n)) return false;
  return (
    new RegExp(`\\bnot (the |a |an )?${onFile}\\b`).test(n) ||
    new RegExp(`\\b(didn t|did not|never|not going to|am not|i m not) (buy|buying|bought|get|getting) (a |an |the )?${onFile}\\b`).test(n) ||
    (otherMake && FIRST_PERSON_VEHICLE.test(n))
  );
}

/** Once the vehicle is disputed, naming another make again ("Are you listening? Audi!") is the same correction. */
function repeatsVehicleCorrection(norm: string, state: CallState): boolean {
  return Boolean(state.vehicle_disputed) && namesOtherMake(norm, state.dealConfig) && !THIRD_PARTY.test(` ${norm} `);
}

/** Max's reply to a vehicle correction: acknowledge once, never argue, never the same reply twice. */
function vehicleCorrectionReply(state: CallState): string {
  state.vehicle_disputed = true;
  state.vehicle_corrections = (state.vehicle_corrections || 0) + 1;
  const question = state.step0_completed
    ? pendingQuestion(state)
    : lastQuestionOf(state.last_spoken_text) || L.STEP_0_GREETING;
  if (state.vehicle_corrections === 1) return `${L.VEHICLE_NOTED_LINE} ${question}`;
  if (state.vehicle_corrections === 2) return `${L.VEHICLE_CONFIRM_LINE} ${question}`;
  return question;
}

/** After a vehicle correction, every line says "your new vehicle" instead of the make and model on file. */
export function scrubDisputedVehicle(text: string, state: CallState): string {
  if (!state.vehicle_disputed || !text) return text;
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const { vehicle_year: year, vehicle_make: make, vehicle_model: model } = state.dealConfig;
  const models = [...new Set([model, formatSpeechText(model)].filter(Boolean))].map(esc).join("|");
  let out = text;
  if (make) {
    const full = new RegExp(`(${esc(year)}\\s+)?${esc(make)}(\\s+(${models}))?`, "gi");
    out = out.replace(full, (m, _y, withModel) => (withModel ? "new vehicle" : m));
  }
  if (models) out = out.replace(new RegExp(`(${esc(year)}\\s+)?\\b(${models})\\b`, "gi"), "new vehicle");
  out = out.replace(/\bnew new vehicle\b/gi, "new vehicle");
  if (make) {
    // A bare make ("Mazda is like any other manufacturer") becomes the manufacturer
    out = out.replace(new RegExp(`(^|[.!?]\\s+|"\\s*)${esc(make)}\\b`, "g"), "$1Your manufacturer");
    out = out.replace(new RegExp(`\\b${esc(make)}\\b`, "gi"), "your manufacturer");
  }
  return out;
}

// "not paying for anything extra", "no extras", "you always upsell", "don't pressure me", "scam". Takes the normalized transcript.
export function isPressureObjection(norm: string): boolean {
  if (/\btire pressure\b/.test(norm)) return false;
  return (
    /\b(not paying|won t pay|wont pay|will not pay|not going to pay|not buying anything|don t want anything|dont want anything|do not want anything|no extras?|nothing extra|anything extra)\b/.test(norm) ||
    /\b(upsell\w*|pushy|push me|pushing me|pressure|pressuring|scam\w*|rip ?off|don t trust|dont trust|do not trust)\b/.test(norm)
  );
}

// Pause / hold / interjection ("wait", "hold on", "I changed my mind", "I don't want to continue",
// "let me finish"): never an answer, never advances the beat. Takes the normalized transcript.
export function isPauseRequest(norm: string): boolean {
  return (
    /^(wait|wait wait|wait wait wait|actually wait|no wait)$/.test(norm) ||
    /\b(hold on|hold up|hang on|wait a (sec|second|minute|moment)|one sec(ond)?|give me a (sec|second|minute|moment)|let me think|changed my mind|change my mind|don t want to continue|dont want to continue|do not want to continue|never mind|nevermind)\b/.test(norm) ||
    /\b(let me (tell you|speak|finish|complete)|listen to me|listen first|hear me out)\b/.test(norm)
  );
}

// "okay, continue", "go on", "fine, continue", "yes go ahead": the customer is ready to carry on
const CONTINUE_WORDS = new Set("continue go on ahead keep going carry proceed please let s lets you can".split(" "));
function isContinuePhrase(norm: string): boolean {
  const words = norm.split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every((w) => BARE_ACK.has(w) || CONTINUE_WORDS.has(w));
}

// "too much", "can't afford that", "can you do better", "I'll give you $2 a day". Takes the normalized transcript.
export function isEarlyPriceObjection(norm: string): boolean {
  return (
    /\b(too much|too expensive|too pricey|too high|can t afford|cant afford|cannot afford|can not afford|do better|better (price|deal)|best (price|deal)|lower (the |your )?price|discount|cheaper|knock (it|that|some) (down|off)|come down)\b/.test(norm) ||
    (parseNamedDailyPrice(norm) !== null && /\b(give you|pay|offer|how about|what about|do it for|i ll do)\b/.test(norm))
  );
}

// Words that can be a whole answer on their own. Any other lone word is treated as a fragment.
const ONE_WORD_ANSWERS = new Set(
  ("yes yeah yep yup ya yea yah aye ok okay k sure fine right correct true absolutely definitely certainly " +
    "alright good great perfect awesome cool nice excellent no nope nah never maybe proceed continue next " +
    "go understood understand gotcha agreed agree deal done ready mhm hmm hm uh um thanks thank").split(" ")
);

/** A lone word that is not an answer ("oh", "I", "sorry"): a speech-recognition fragment */
export function isLoneFragment(transcript: string): boolean {
  const words = transcript.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  return words.length === 1 && !ONE_WORD_ANSWERS.has(words[0]);
}

/** Free AI: the customer refused or pushed back on the price ("No", "too much", "what's your lowest?") */
export function isPricePushback(transcript: string): boolean {
  const n = transcript.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  return (
    isPriceRefusal(transcript) ||
    isPlainNo(n) ||
    /\b(too (much|expensive|high|pricey)|lower|cheaper|lowest|best (price|you can do)|final offer|discount|can t afford|cant afford|bring it down|come down|that s a lot|thats a lot)\b/.test(n)
  );
}

// A plain refusal with nothing else in it ("no", "nope", "no thanks", "not interested")
export function isPlainNo(norm: string): boolean {
  return /^(no|nope|nah|no thanks|no thank you|not really|not interested|i m not interested|im not interested|i don t think so|i dont think so|that doesn t work|that doesnt work|doesn t work for me|not for me|i ll pass|ill pass|pass)( (max|sir|man|thanks|thank you))?$/.test(norm);
}

/**
 * A clear refusal of the package or the price ("No. I'm not paying for any of it", "Keep just the
 * factory warranty", "no package"). At the price and the close it is never a yes and never accepts a
 * price the customer names while refusing it (test batch 2026-11-14: both confirmed refused sales).
 */
export function isPriceRefusal(transcript: string): boolean {
  const n = transcript.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  if (/^(no|nope|nah)\b/.test(n) && !/^no (problem|worries|doubt)\b/.test(n)) return true;
  return /\b(not paying|won t pay|wont pay|not buying|not going to buy|don t want (it|the|any|that|this)|dont want (it|the|any|that|this)|do not want|no package|no protection|no extras|nothing extra|anything extra|without (the |any )?(package|protection|coverage)|keep (just |only )?(the |my )?factory|factory warranty only|just the factory|only the factory|not interested|i ll pass|ill pass|no deal)\b/.test(n);
}

// Deterministic rule-based classification fallback (also used for unit/simulation tests)
export function classifyCustomerInputRuleBased(
  transcript: string,
  currentBeatId: number,
  ladder: readonly number[] = DEFAULT_LADDER
): ClassificationResult {
  const norm = transcript.toLowerCase().replace(/[^a-z0-9 ]/g, " ").trim();
  const words = norm.split(/\s+/).filter(Boolean);
  // Prices in the customer's words, against this call's ladder (read from the raw transcript: "3.50")
  const namedPrice = namedDailyPrice(transcript, ladder);
  const namesPriceBelowOpening = namedPrice !== null && namedPrice < ladder[0] - 0.005;
  // "four dollars sounds good": the opening price, said back
  const saysOpeningPrice =
    norm.includes(spokenPrice(ladder[0]).replace(/-/g, " ").replace(/ cents?$/, "")) || (namedPrice !== null && samePrice(namedPrice, ladder[0]));

  if (words.length === 0) {
    return { intent: "garbled", topic_beat_ids: [] };
  }

  // 0. Avatar Script Echo Protection: Never treat Max's own script echoed from laptop speakers as user progression
  if (isAvatarScriptEcho(transcript)) {
    return { intent: "avatar_echo", topic_beat_ids: [] };
  }

  // 0.5. Recording objection at Beat 1
  if (
    currentBeatId === 1 &&
    (norm.includes("don t want to be recorded") ||
      norm.includes("dont want to be recorded") ||
      norm.includes("do not want to be recorded") ||
      norm.includes("not recorded") ||
      norm.includes("not want to be recorded") ||
      norm.includes("stop recording") ||
      norm.includes("stop the recording") ||
      norm.includes("don't want to be recorded") ||
      norm.includes("dont record") ||
      norm.includes("do not record") ||
      norm.includes("consent to recording") ||
      norm.includes("consent to be recorded"))
  ) {
    return { intent: "human_request", topic_beat_ids: [] };
  }

  // 0.6. Customer hanging up / ending call
  if (
    norm.includes("hang up") ||
    norm.includes("hanging up") ||
    norm.includes("gonna hang up") ||
    norm.includes("going to hang up") ||
    // An explicit goodbye ends the call. A bare "stop" does not: mid-line it is a pause request.
    /\b(good ?bye|bye bye|end (the|this) (call|session)|stop (the|this) (call|session))\b/.test(norm) ||
    norm === "bye"
  ) {
    return { intent: "hang_up", topic_beat_ids: [] };
  }

  // 0.7. Another language: the script is English-only
  if (isOtherLanguage(norm)) {
    return { intent: "language_request", topic_beat_ids: [] };
  }

  // 1. AI Question (check before human request so questions like "are you an AI avatar or a real person?" are handled as AI disclosure)
  if (
    norm.includes("are you an ai") ||
    norm.includes("are you a robot") ||
    norm.includes("are you real") ||
    norm.includes("are you a real person") ||
    norm.includes("real person or") ||
    norm.includes("or a real person") ||
    norm.includes("are you an avatar") ||
    norm.includes("is this ai") ||
    norm.includes("is this a real person") ||
    norm.includes("am i talking to an ai") ||
    norm.includes("am i talking to a real person") ||
    norm.includes("ai avatar")
  ) {
    return { intent: "ai_question", topic_beat_ids: [] };
  }

  // 1.2. Human request (explicit request to speak with / transfer to a human)
  if (
    norm.includes("speak to a human") ||
    norm.includes("talk to a human") ||
    norm.includes("speak with a human") ||
    norm.includes("talk with a human") ||
    norm.includes("talk to a person") ||
    norm.includes("speak to a person") ||
    norm.includes("talk to a real person") ||
    norm.includes("speak to a real person") ||
    norm.includes("get me a real person") ||
    norm.includes("give me a real person") ||
    norm.includes("connect me to a human") ||
    norm.includes("connect me with a human") ||
    norm.includes("human manager") ||
    norm.includes("speak to someone else") ||
    norm.includes("talk to someone else") ||
    norm.includes("transfer me") ||
    norm.includes("get me a manager") ||
    norm.includes("speak to your manager")
  ) {
    return { intent: "human_request", topic_beat_ids: [] };
  }

  // 1.3. Vehicle Mismatch / Car Discrepancy (e.g. "buying a Maybach", "I was buying Maybach", "that's not my car", "confirm which car", "how can you ask me that")
  // MUST be checked before generic negation 'no' or generic greetings!
  const isVehicleDiscrepancy =
    // Only a first-person claim about this car: a make in a sentence about someone else is not one
    isVehicleCorrection(norm) ||
    norm.includes("not buying a mazda") ||
    norm.includes("not a mazda") ||
    norm.includes("not my car") ||
    norm.includes("wrong car") ||
    norm.includes("wrong vehicle") ||
    norm.includes("different car") ||
    norm.includes("different vehicle") ||
    norm.includes("which car") ||
    norm.includes("confirm which car") ||
    norm.includes("what car") ||
    norm.includes("which vehicle") ||
    norm.includes("how can you ask me that") ||
    // "It's a CX-30, not a CX-5" (hyphens are spaces here)
    /\b(it s|its|it is|i m buying|i bought|getting|got) (a |the )?(mazda )?cx \d+/.test(norm) ||
    /\bnot (a |the )?(mazda )?cx \d+/.test(norm);

  if (isVehicleDiscrepancy) {
    return { intent: "vehicle_discrepancy", topic_beat_ids: [] };
  }

  // 1.35. Sales-pressure objection before the price ("I'm not paying for anything extra", "you always
  // upsell"): reassure, never answer it as an unknown question. From Beat 22 a "not paying" is a
  // price objection and belongs to the negotiation.
  if (currentBeatId < 22 && isPressureObjection(norm)) {
    return { intent: "pressure_objection", topic_beat_ids: [] };
  }

  // 1.36. Haggling before the price is quoted ("that's too much", "I'll give you $2 a day"): the price
  // comes at Beat 22, so nothing here is a counter-offer
  if (currentBeatId < 22 && isEarlyPriceObjection(norm)) {
    return { intent: "early_price_objection", topic_beat_ids: [] };
  }

  // 1.4. Manufacturer Warranty vs Dealership Vehicle Protection (e.g. "is this provided by the manufacturer", "should I buy the new one")
  const isManufacturerVsDealer =
    norm.includes("provided by the manufacturer") ||
    norm.includes("provided by manufacturer") ||
    norm.includes("by the manufacturer") ||
    norm.includes("from the manufacturer") ||
    norm.includes("does this provided") ||
    norm.includes("is this provided") ||
    norm.includes("comes from the manufacturer") ||
    norm.includes("should i buy the new one") ||
    norm.includes("should i buy a new one") ||
    norm.includes("buy the new one") ||
    norm.includes("buy a new one") ||
    norm.includes("buy the new warranty") ||
    norm.includes("buy a new warranty") ||
    norm.includes("new warranty or") ||
    norm.includes("is this from mazda") ||
    norm.includes("is this third party") ||
    norm.includes("who provides this") ||
    norm.includes("who provides the warranty");

  if (isManufacturerVsDealer) {
    return { intent: "manufacturer_vs_dealer", topic_beat_ids: [] };
  }

  // 1.5. Identity questions (e.g. "who's this", "who are you", "what's your name", "who am i talking to", "yeah who's this")
  if (
    norm.includes("who is this") ||
    norm.includes("whos this") ||
    norm.includes("who s this") ||
    norm.includes("who is speaking") ||
    norm.includes("who are you") ||
    norm.includes("who am i talking") ||
    norm.includes("who am i speaking") ||
    norm.includes("what is your name") ||
    norm.includes("whats your name") ||
    norm.includes("what s your name") ||
    norm.includes("who is that") ||
    norm.includes("who s that") ||
    norm.includes("who that") ||
    norm.includes("who this") ||
    norm === "who"
  ) {
    return { intent: "identity_question", topic_beat_ids: [] };
  }

  // 1.6. Sales call inquiry (e.g. "is this a sales call", "are you selling me something", "trying to sell")
  if (
    norm.includes("sales call") ||
    norm.includes("sell me") ||
    norm.includes("trying to sell") ||
    norm.includes("selling something") ||
    norm.includes("selling me")
  ) {
    return { intent: "sales_question", topic_beat_ids: [] };
  }

  // 1.65. Confused about Max's role ("I don't understand what you do", "what's your job")
  if (/\b(what (do|exactly do) you do|what you do|what is your (job|role)|whats your (job|role)|what s your (job|role)|what are you for)\b/.test(norm)) {
    return { intent: "role_confusion", topic_beat_ids: [] };
  }

  // 1.7. Call purpose inquiry (e.g. "what is this about", "why are we doing this", "what is this call for")
  if (
    norm.includes("what is this about") ||
    norm.includes("whats this about") ||
    norm.includes("why are we doing this") ||
    norm.includes("what is this for") ||
    norm.includes("whats this for") ||
    norm.includes("what are we doing") ||
    norm.includes("why am i here")
  ) {
    return { intent: "call_purpose", topic_beat_ids: [] };
  }

  // 1.8. Mid-call presence checks / greetings (e.g. "hey", "hello", "hi", "hey max", "are you there", "why aren't you responding")
  if (
    norm === "hey" ||
    norm === "hi" ||
    norm === "hello" ||
    norm === "hey max" ||
    norm === "hello max" ||
    norm === "hi max" ||
    norm.includes("are you there") ||
    norm.includes("you there") ||
    norm.includes("why aren t you responding") ||
    norm.includes("why arent you responding") ||
    norm.includes("why aren t you answering") ||
    norm.includes("why arent you answering") ||
    norm.includes("not responding") ||
    norm.includes("not answering") ||
    norm.includes("are you listening") ||
    norm.includes("can you hear me") ||
    norm.includes("anybody there") ||
    norm.includes("anyone there") ||
    norm.includes("are you still there") ||
    // Live call 1ee5181b: the customer waiting on a question they never heard
    norm.includes("say something") ||
    /\bwhat (was|s|is) the question\b/.test(norm) ||
    /\bwhy (aren t|arent|are not) you (asking|speaking|talking|saying)\b/.test(norm)
  ) {
    return { intent: "greeting_check", topic_beat_ids: [] };
  }

  // 3. Restart request
  if (
    norm.includes("start over") ||
    norm.includes("from the beginning") ||
    norm.includes("restart")
  ) {
    return { intent: "restart_request", topic_beat_ids: [] };
  }

  // 3.4. Checking a number Max said ("you mean seven thousand?"): answer it from the knowledge base,
  // never re-recite the beat. Before the offer only; from Beat 22 on, numbers are negotiation (5.5).
  if (currentBeatId < 22 && isNumberClarification(norm)) {
    return { intent: "number_clarification", topic_beat_ids: [] };
  }

  // 3.5. "Why do you keep asking me that": re-ask only the current check-in
  if (
    norm.includes("why do you keep asking") ||
    norm.includes("why are you asking") ||
    norm.includes("why do you ask") ||
    norm.includes("you already asked") ||
    norm.includes("why you keep asking")
  ) {
    return { intent: "why_asking", topic_beat_ids: [] };
  }

  // 3.6. "I still don't get it", "I'm confused": an explanation once, then "which part?"
  if (/\b(don t get it|dont get it|do not get it|i m confused|im confused|i am confused|i m lost|im lost|makes no sense|doesn t make sense|doesnt make sense|not following|you lost me)\b/.test(norm)) {
    return { intent: "confusion", topic_beat_ids: [] };
  }

  // 4. Repeat request, including asking Max to re-explain what he just said
  if (isReExplainRequest(norm)) {
    return { intent: "repeat_request", topic_beat_ids: [] };
  }

  // 4.5. Pause / hold, before any beat-specific answer rule ("hold on" is not an answer to Beat 4)
  if (isPauseRequest(norm)) {
    return { intent: "pause_request", topic_beat_ids: [] };
  }

  // 5. Price ask / Bottom line price inquiry
  if (
    norm.includes("how much") ||
    norm.includes("what is the price") ||
    norm.includes("whats the price") ||
    norm.includes("what s the price") ||
    norm.includes("what does it cost") ||
    norm.includes("what does this cost") ||
    norm.includes("what does that cost") ||
    norm.includes("how much is this") ||
    norm.includes("what is the monthly") ||
    norm.includes("bottom line price") ||
    norm.includes("bottom line") ||
    norm.includes("exact cost") ||
    norm.includes("what is this wrap protection going to cost") ||
    norm.includes("going to cost me") ||
    norm.includes("what will it cost") ||
    norm.includes("tell me the price") ||
    norm.includes("pay as i go") ||
    norm.includes("pay as you go")
  ) {
    return { intent: "price_ask", topic_beat_ids: [] };
  }

  // 5.1. Casual price asks before the offer ("what's this gonna cost me", "and the price?").
  // From Beat 22 on, cost talk is negotiation and is handled in 5.5.
  if (
    currentBeatId < 22 &&
    (norm.includes("gonna cost") ||
      norm.includes("going to cost") ||
      norm.includes("and the price") ||
      norm.includes("about the price") ||
      norm.includes("what about price") ||
      norm.includes("what s the cost") ||
      norm.includes("whats the cost") ||
      norm.includes("what is the cost") ||
      norm === "price" ||
      norm.endsWith(" the price"))
  ) {
    return { intent: "price_ask", topic_beat_ids: [] };
  }

  // 5.5. Contextual Progression & Negotiation at Beats 22-25 (Evaluate BEFORE generic topic keywords!)
  // A plain "no" to the offer or to a lower price ("no", "nope", "not interested"): the next step
  // down the approved ladder, not the same $4 pitch again (test call 888ec8fb)
  if (
    (currentBeatId === 22 || currentBeatId === 23) &&
    (isPlainNo(norm) || /\b(just (the |my )?factory warranty|keep (just )?(the |my )?factory|factory warranty only|not today|no package)\b/.test(norm))
  ) {
    return { intent: "negotiate_price", topic_beat_ids: [] };
  }

  if (currentBeatId >= 22) {
    const isCloseConfirmation =
      norm.includes("works") ||
      norm.includes("let s do it") ||
      norm.includes("lets do it") ||
      norm.includes("let's do it") ||
      norm.includes("take it") ||
      norm.includes("i'll take it") ||
      norm.includes("ill take it") ||
      norm.includes("sounds good") ||
      norm.includes("sounds great") ||
      norm.includes("that works") ||
      norm.includes("works for me") ||
      norm.includes("confirm") ||
      norm.includes("forward") ||
      norm.includes("finish the paperwork") ||
      norm.includes("finalize") ||
      norm.includes("we have a deal") ||
      norm.includes("it's a deal") ||
      norm.includes("its a deal") ||
      norm.includes("it s a deal") ||
      norm === "deal" ||
      (norm.includes("deal") && !norm.includes("no deal") && !norm.includes("best deal") && !norm.includes("better deal"));

    if (isCloseConfirmation) {
      return { intent: "agree", topic_beat_ids: [] };
    }

    const isCounterOfferOrFloorPush =
      // any price below the opening one ("three fifty", "$3.25", "two dollars", "twenty a month")
      namesPriceBelowOpening ||
      norm.includes("cheaper") ||
      norm.includes("can you do") ||
      norm.includes("better on the price") ||
      norm.includes("too expensive") ||
      norm.includes("too much") ||
      norm.includes("too high") ||
      norm.includes("still high") ||
      norm.includes("is high") ||
      norm.includes("higher than") ||
      norm.includes("more than") ||
      norm.includes("budget") ||
      norm.includes("afford") ||
      norm.includes("lower the price") ||
      norm.includes("lower") ||
      norm.includes("discount") ||
      norm.includes("best deal") ||
      norm.includes("best price") ||
      norm.includes("best you can") ||
      norm.includes("do better") ||
      norm.includes("no deal") ||
      norm.includes("come down") ||
      norm.includes("20 dollars a month") ||
      norm.includes("twenty dollars") ||
      norm.includes("20 a month") ||
      // "I'll give you $2 a day" (digits): a named daily price, only while the price is on the table
      (currentBeatId <= 24 && parseNamedDailyPrice(norm) !== null && /\b(give you|pay|offer|how about|what about|do it for|i ll do|dollars?|bucks|a day)\b/.test(norm));

    if (isCounterOfferOrFloorPush) {
      return { intent: "negotiate_price", topic_beat_ids: [] };
    }

    // A compliment with no yes in it is not an answer to the offer or confirmation
    if (isVehicleCompliment(norm) && !/\b(yes|yeah|yep)\b/.test(norm)) {
      return { intent: "compliment", topic_beat_ids: [] };
    }

    if (currentBeatId === 22) {
      if (
        norm.includes("sounds good") ||
        norm.includes("sounds great") ||
        norm.includes("great protection") ||
        norm.includes("reasonable") ||
        saysOpeningPrice ||
        norm.includes("agree") ||
        norm.includes("yes") ||
        norm.includes("focus on") ||
        norm.includes("options")
      ) {
        return { intent: "agree", topic_beat_ids: [] };
      }
    }

    if (currentBeatId === 23) {
      if (
        norm.includes("value") ||
        norm.includes("warranty") ||
        norm.includes("tire") ||
        norm.includes("maintenance") ||
        saysOpeningPrice ||
        norm.includes("fair") ||
        norm.includes("agree") ||
        norm.includes("yes") ||
        norm.includes("sounds good") ||
        norm.includes("works for me") ||
        norm.includes("both") ||
        namedCoverages(norm).length > 0 ||
        NAMES_ALL_COVERAGES.test(norm)
      ) {
        return { intent: "agree", topic_beat_ids: [] };
      }
    }

    if (currentBeatId === 24) {
      if (
        norm.includes("confirm") ||
        norm.includes("forward") ||
        norm.includes("yes") ||
        norm.includes("ready") ||
        norm.includes("sounds good") ||
        norm.includes("finalize") ||
        norm.includes("absolutely")
      ) {
        return { intent: "agree", topic_beat_ids: [] };
      }
    }

    if (currentBeatId === 25) {
      return { intent: "agree", topic_beat_ids: [] };
    }
  }

  // 5.65. A lone word that is not an answer ("up", "there", "are", "can"): a recognition fragment.
  // Test calls took these as "yes" and moved on; at Beat 23 "up" confirmed the full package.
  if (words.length === 1 && !ONE_WORD_ANSWERS.has(words[0])) {
    return { intent: "garbled", topic_beat_ids: [] };
  }

  // 5.7. Never an answer to the beat's own question, whatever words it contains:
  //  - a "why" question ("Why should I buy yours?" counted as agreement at Beats 4 and 5), or any
  //    other question ("Is this mandatory?" counted as the answer to Beat 4's open question)
  //  - a story about someone else's car ("my brother in law has a Toyota and he never bought any
  //    warranty" counted as "no walkaround" at Beat 3). "My wife and I drove it" is still an answer.
  if (
    (/^(why|how come)\b/.test(norm) && !/^why not\b/.test(norm)) ||
    (transcript.trim().endsWith("?") && /^(is|are|do|does|did|can|could|will|would|should|what|how|who|when|where)\b/.test(norm)) ||
    /\b(mandatory|required|optional)\b/.test(norm) ||
    /\b(my|his|her|their|our) (brother|sister|mother|father|mom|dad|wife|husband|son|daughter|uncle|aunt|cousin|friend|neighbou?r|coworker|boss)( in law)? (has|had|owns|owned|bought|drives|drove|got|never|always)\b/.test(norm)
  ) {
    return { intent: "other", topic_beat_ids: [] };
  }

  // 5.75. Customer answers Beat 1 (Legal Disclosure & Agreement to proceed)
  if (currentBeatId === 1) {
    const isExplicitNegation =
      norm === "no" || norm === "nope" || norm.startsWith("no ") || norm.includes("don't agree") || norm.includes("dont agree");
    const isCompliment =
      norm.includes("love") ||
      norm.includes("beautiful") ||
      norm.includes("dream") ||
      norm.includes("gorgeous") ||
      norm.includes("amazing");
    const isStep0RapportTail =
      norm.includes("was good") ||
      norm.includes("it was good") ||
      norm.includes("been good") ||
      norm.includes("good so far") ||
      norm.includes("great experience") ||
      norm.includes("treated us well") ||
      norm.includes("treated me well") ||
      norm === "good" ||
      norm === "great" ||
      norm === "fine thanks";

    if (isStep0RapportTail) {
      return { intent: "repeat_request", topic_beat_ids: [] };
    }

    if (!isExplicitNegation && !isVehicleDiscrepancy && !isManufacturerVsDealer && !isCompliment) {
      if (
        norm === "ok" ||
        norm === "okay" ||
        norm === "yes" ||
        norm === "yeah" ||
        norm === "yep" ||
        norm === "sure" ||
        norm === "fine" ||
        norm.startsWith("fine ") ||
        norm === "alright" ||
        norm === "understood" ||
        norm === "i understand" ||
        norm === "sounds good" ||
        norm === "go ahead" ||
        norm === "proceed" ||
        norm === "makes sense" ||
        norm.startsWith("yes ") ||
        norm.startsWith("yeah ") ||
        norm.startsWith("okay ") ||
        norm.startsWith("ok ") ||
        norm.startsWith("sounds good") ||
        norm.includes("understand") ||
        norm.includes("understanding") ||
        norm.includes("i agree") ||
        norm.includes("fine with me") ||
        norm.includes("ready to proceed")
      ) {
        return { intent: "agree", topic_beat_ids: [] };
      }
    }
  }

  // 5.76. Customer answers Beat 2 (Test Drive Qualifying Question)
  if (currentBeatId === 2) {
    const isExplicitNoDrive =
      norm === "no" ||
      norm === "nope" ||
      norm.startsWith("no ") ||
      norm.includes("didn t drive") ||
      norm.includes("didnt drive") ||
      norm.includes("did not drive") ||
      norm.includes("haven t driven") ||
      norm.includes("havent driven") ||
      norm.includes("haven t") ||
      norm.includes("havent") ||
      norm.includes("didn t get a chance") ||
      norm.includes("didnt get a chance") ||
      norm.includes("did not get a chance") ||
      norm.includes("not yet") ||
      norm.includes("never drove") ||
      norm.includes("didn t get to") ||
      norm.includes("didnt get to") ||
      norm.includes("did not get to") ||
      norm.includes("didn t") ||
      norm.includes("didnt") ||
      norm.includes("never got to drive");

    if (isExplicitNoDrive) {
      return { intent: "no", topic_beat_ids: [] };
    }

    const hasProgressionWord =
      norm.includes("did that") ||
      norm.includes("drove") ||
      norm.includes("drive");

    const isExplicitYesDrive =
      norm === "yes" ||
      norm === "yeah" ||
      norm === "yep" ||
      norm === "i did" ||
      norm === "we did" ||
      norm === "yes i did" ||
      norm === "yeah i did" ||
      norm === "sure did" ||
      norm === "absolutely" ||
      norm === "definitely" ||
      norm.startsWith("yes ") ||
      norm.startsWith("yeah ") ||
      norm.includes("drove it") ||
      norm.includes("test drive") ||
      norm.includes("test drove") ||
      norm.includes("took it out") ||
      norm.includes("for a spin") ||
      norm.includes("drove the car") ||
      norm.includes("drove the vehicle") ||
      hasProgressionWord;

    if (isExplicitYesDrive) {
      return { intent: "agree", topic_beat_ids: [] };
    }
  }

  // 5.77. Customer answers Beat 3 (Walkaround Qualifying Question)
  if (currentBeatId === 3) {
    const isExplicitNoWalkaround =
      norm === "no" ||
      norm === "nope" ||
      norm.startsWith("no ") ||
      norm.includes("didn t") ||
      norm.includes("didnt") ||
      norm.includes("did not") ||
      norm.includes("never") ||
      norm.includes("rushed") ||
      norm.includes("not really");

    if (isExplicitNoWalkaround) {
      return { intent: "no", topic_beat_ids: [] };
    }

    const isExplicitYesWalkaround =
      norm === "yes" ||
      norm === "yeah" ||
      norm === "yep" ||
      norm === "he did" ||
      norm === "they did" ||
      norm === "we did" ||
      norm === "yes he did" ||
      norm === "yeah he did" ||
      norm === "sure did" ||
      norm.startsWith("yes ") ||
      norm.startsWith("yeah ") ||
      norm.includes("showed me") ||
      norm.includes("walkaround") ||
      norm.includes("walk around") ||
      norm.includes("went over");

    if (isExplicitYesWalkaround) {
      return { intent: "agree", topic_beat_ids: [] };
    }
  }

  // 5.8. Customer answers Beat 4 (Warranty Understanding inquiry - open)
  if (currentBeatId === 4) {
    const isExplicitNoWarranty =
      norm.startsWith("no") ||
      norm.includes("didn t") ||
      norm.includes("didn't") ||
      norm.includes("did not") ||
      norm.includes("never") ||
      norm.includes("nothing") ||
      norm.includes("not really") ||
      norm.includes("no one told") ||
      norm.includes("didnt");

    if (isExplicitNoWarranty) {
      return { intent: "no", topic_beat_ids: [] };
    }

    // Filler sounds like "uh", "hmm", "well" do NOT answer open question
    const fillers = new Set(["uh", "um", "hmm", "hm", "well", "ah", "er", "uh huh", "mhm"]);
    if (fillers.has(norm) || words.every(w => fillers.has(w))) {
      return { intent: "other", topic_beat_ids: [] };
    }

    // Any real sentence answers (at least 2 words or a meaningful explanation)
    if (words.length >= 2 || norm.includes("warranty") || norm.includes("cover") || norm.includes("everything")) {
      return { intent: "agree", topic_beat_ids: [] };
    }
  }

  // 6. In-script question matching
  if (
    norm.includes("what does it cover") ||
    norm.includes("what is covered") ||
    norm.includes("tell me about the warranty")
  ) {
    return { intent: "question_in_script", topic_beat_ids: [6] };
  }
  if (
    norm.includes("wear and tear") ||
    norm.includes("what causes breakdowns")
  ) {
    return { intent: "question_in_script", topic_beat_ids: [8, 9, 10] };
  }
  if (
    norm.includes("how much are parts") ||
    norm.includes("repair costs") ||
    norm.includes("cost of repair") ||
    norm.includes("repair actually cost") ||
    norm.includes("what does a repair cost") ||
    norm.includes("what does repair cost") ||
    (norm.includes("repair") && norm.includes("cost")) ||
    (norm.includes("parts") && norm.includes("cost"))
  ) {
    return { intent: "question_in_script", topic_beat_ids: [13, 14, 15] };
  }
  const isTireExclusionOrCustom =
    norm.includes("own tire") ||
    norm.includes("my own tires") ||
    norm.includes("don t need tire") ||
    norm.includes("dont need tire") ||
    norm.includes("drop the tire") ||
    norm.includes("without the tire") ||
    norm.includes("remove the tire");

  const isOilExclusionOrCustom =
    norm.includes("own oil") ||
    norm.includes("my own oil") ||
    norm.includes("do my own") ||
    norm.includes("don t need maintenance") ||
    norm.includes("dont need maintenance");

  if (!isTireExclusionOrCustom && (norm.includes("tire") || norm.includes("wheel"))) {
    return { intent: "question_in_script", topic_beat_ids: [17] };
  }
  if (!isOilExclusionOrCustom && (norm.includes("oil change") || norm.includes("maintenance"))) {
    return { intent: "question_in_script", topic_beat_ids: [18] };
  }

  // 7. Out-of-script question
  if (
    norm.includes("interest rate") ||
    norm.includes("apr") ||
    norm.includes("trade in") ||
    norm.includes("dealer fee") ||
    norm.includes("down payment")
  ) {
    return { intent: "question_out_of_script", topic_beat_ids: [] };
  }

  // 7.1. Spouse / Wife decision-maker objection
  if (
    norm.includes("my wife") ||
    norm.includes("ask my wife") ||
    norm.includes("wife handles") ||
    norm.includes("wife makes") ||
    norm.includes("check with my wife") ||
    norm.includes("my husband")
  ) {
    return { intent: "spouse_objection", topic_beat_ids: [] };
  }

  // 7.2. Auto Insurance vs Mechanical Protection question
  if (
    norm.includes("car insurance") ||
    norm.includes("auto insurance") ||
    (norm.includes("insurance") && norm.includes("cover"))
  ) {
    return { intent: "insurance_question", topic_beat_ids: [] };
  }

  // 7.3. Cancellation / Transferability question
  if (
    norm.includes("cancel") ||
    norm.includes("refund") ||
    norm.includes("money back") ||
    (norm.includes("sell the car") && norm.includes("what happen"))
  ) {
    return { intent: "cancellation_question", topic_beat_ids: [] };
  }

  // 8. Explicit No
  if (
    norm === "no" ||
    norm === "nope" ||
    norm === "not really" ||
    norm.startsWith("no ") ||
    norm.endsWith(" no") ||
    norm.includes(" no ") ||
    norm.includes("still no") ||
    norm.includes("no thanks")
  ) {
    return { intent: "no", topic_beat_ids: [] };
  }

  // 8.5. Tech check & video/audio connection confirmation (e.g. "I can see you", "Yeah I can see you", "Loud and clear")
  // MUST NOT advance sales script beats (e.g. Qualifying questions)
  const isTechCheckPhrase =
    norm.includes("see you") ||
    norm.includes("hear you") ||
    norm.includes("hear and see") ||
    norm.includes("see and hear") ||
    norm.includes("loud and clear") ||
    norm.includes("can see") ||
    norm.includes("can hear") ||
    norm.includes("i see you") ||
    norm.includes("i hear you");

  if (isTechCheckPhrase) {
    return { intent: "tech_check_ack", topic_beat_ids: [] };
  }


  // 8.65. Beat 4 Qualifying Question ("What's your understanding of the warranty...")
  // When customer explains what the salesperson told them, advance to Beat 5
  if (currentBeatId === 4) {
    if (
      norm.includes("explained") ||
      norm.includes("told me") ||
      norm.includes("said that") ||
      norm.includes("went over") ||
      norm.includes("mentioned") ||
      norm.includes("basic") ||
      norm.includes("factory warranty") ||
      norm.includes("manufacturer") ||
      norm.includes("some of") ||
      norm.includes("not much") ||
      norm.includes("a little") ||
      norm.includes("showed me")
    ) {
      return { intent: "agree", topic_beat_ids: [] };
    }
  }

  // 8.66. Beat 22 Offer Pitch -> Advance to Beat 23 (Negotiation/Value)
  if (currentBeatId === 22) {
    if (
      norm.includes("sounds good") ||
      norm.includes("sounds great") ||
      norm.includes("great protection") ||
      norm.includes("let's do it") ||
      norm.includes("lets do it") ||
      saysOpeningPrice ||
      norm.includes("agree") ||
      norm.includes("yes") ||
      norm.includes("deal") ||
      norm.includes("focus on") ||
      norm.includes("options")
    ) {
      return { intent: "agree", topic_beat_ids: [] };
    }
  }

  // 8.67. Beat 23 Negotiation Value -> Advance to Beat 24 (Verbal Close)
  if (currentBeatId === 23) {
    if (
      norm.includes("value") ||
      norm.includes("warranty") ||
      norm.includes("tire") ||
      norm.includes("maintenance") ||
      saysOpeningPrice ||
      norm.includes("fair") ||
      norm.includes("agree") ||
      norm.includes("yes") ||
      norm.includes("sounds good") ||
      norm.includes("both")
    ) {
      return { intent: "agree", topic_beat_ids: [] };
    }
  }

  // 8.68. Beat 24 Verbal Close Confirmation -> Advance to Beat 25 (Verification)
  if (currentBeatId === 24) {
    if (
      norm.includes("confirm") ||
      norm.includes("forward") ||
      norm.includes("yes") ||
      norm.includes("ready") ||
      norm.includes("let's do it") ||
      norm.includes("lets do it") ||
      norm.includes("sounds good") ||
      norm.includes("finalize") ||
      norm.includes("absolutely")
    ) {
      return { intent: "agree", topic_beat_ids: [] };
    }
  }

  // 8.69. Beat 25 Post-Close Verification -> Terminal completion
  if (currentBeatId === 25) {
    if (
      norm.includes("name is") ||
      norm.includes("address") ||
      norm.includes("alex") ||
      norm.includes("terrace") ||
      norm.includes("street") ||
      norm.includes("confirm") ||
      norm.includes("correct") ||
      norm.includes("spelling") ||
      norm.includes("yes")
    ) {
      return { intent: "agree", topic_beat_ids: [] };
    }
  }

  // 8.7. Overwhelmed / Pace adjustment request (e.g. "slow down", "too fast", "moving too fast", "lot of information")
  if (
    norm.includes("slow down") ||
    norm.includes("too fast") ||
    norm.includes("moving too fast") ||
    norm.includes("lot of info") ||
    norm.includes("lot of information") ||
    norm.includes("overwhelmed")
  ) {
    return { intent: "overwhelmed", topic_beat_ids: [] };
  }

  // 8.8. Vehicle compliment, excitement, or humor appreciation (e.g. "I love this car", "beautiful vehicle", "haha that's funny")
  if (
    isVehicleCompliment(norm) ||
    norm.includes("so excited") ||
    norm.includes("can't wait to drive") ||
    norm.includes("cant wait to drive") ||
    norm.includes("pumped") ||
    norm.includes("stoked") ||
    norm.includes("so happy") ||
    norm.includes("thrilled") ||
    norm.includes("haha") ||
    norm.includes("lol") ||
    (!norm.includes("not funny") && !norm.includes("isnt funny") && !norm.includes("isn t funny") && norm.includes("funny")) ||
    norm.includes("hilarious")
  ) {
    return { intent: "compliment", topic_beat_ids: [] };
  }

  // 8.82. Customer Frustration / Impatience / Rush / Markup complaints
  if (
    norm.includes("hurry up") ||
    norm.includes("been waiting") ||
    norm.includes("waiting so long") ||
    norm.includes("taking forever") ||
    norm.includes("waste my time") ||
    norm.includes("wasting my time") ||
    norm.includes("don't waste my time") ||
    norm.includes("dont waste my time") ||
    norm.includes("hate paperwork") ||
    norm.includes("let's get this over") ||
    norm.includes("lets get this over") ||
    norm.includes("tired of waiting") ||
    norm.includes("been here 3 hours") ||
    norm.includes("been here for hours") ||
    norm.includes("annoyed") ||
    norm.includes("frustrated") ||
    norm.includes("too slow") ||
    norm.includes("wrap it up") ||
    norm.includes("get on with it") ||
    norm.includes("get to the point") ||
    norm.includes("markup") ||
    norm.includes("ridiculous") ||
    norm.includes("rip off") ||
    norm.includes("ripoff") ||
    norm.includes("overpriced")
  ) {
    return { intent: "customer_frustrated", topic_beat_ids: [] };
  }

  // 8.83. Customer Anxiety / Fear / Doubt / Buyer's Remorse
  if (
    norm.includes("scared") ||
    norm.includes("nervous") ||
    norm.includes("anxious") ||
    norm.includes("doubt") ||
    norm.includes("worried") ||
    norm.includes("first time buying") ||
    norm.includes("first car") ||
    norm.includes("hesitant") ||
    norm.includes("afraid") ||
    norm.includes("buyer's remorse") ||
    norm.includes("buyers remorse") ||
    norm.includes("afraid of getting ripped") ||
    norm.includes("scared of hidden fees") ||
    norm.includes("hidden cost") ||
    norm.includes("feel pressured") ||
    norm.includes("feeling pressured") ||
    norm.includes("is this a scam") ||
    norm.includes("what if i make a mistake")
  ) {
    return { intent: "customer_anxious", topic_beat_ids: [] };
  }

  // 8.84. Beat 2 / Beat 3 bare progression check (yes_no beats)
  // Evaluated after all objections, pause requests, questions, anxiety, and frustration
  if (currentBeatId === 2 || currentBeatId === 3) {
    const hasProgressionAction =
      norm.includes("go ahead") ||
      norm.includes("go on") ||
      norm.includes("continue") ||
      norm.includes("carry on") ||
      norm.includes("sounds good") ||
      norm.includes("did that") ||
      norm.includes("drove") ||
      norm.includes("drive");

    const isBareAffirmative =
      !hasProgressionAction &&
      (norm === "ok" ||
        norm === "okay" ||
        norm === "alright" ||
        norm === "all right" ||
        norm === "sure" ||
        norm === "fine" ||
        norm === "gotcha" ||
        norm === "cool" ||
        norm === "uh huh" ||
        norm === "mhm" ||
        norm.startsWith("ok ") ||
        norm.startsWith("okay ") ||
        norm.startsWith("alright "));

    if (isBareAffirmative) {
      return { intent: "repeat_request", topic_beat_ids: [] };
    }
  }

  // 9. Comprehensive Natural Affirmation / Progression
  // Handles compound colloquial variations ("yeah, yeah, okay, go on", "ok sure sounds good", "carry on", etc.)
  if (isAffirmativeOrProgression(norm)) {
    return { intent: "agree", topic_beat_ids: [] };
  }

  // Not a harmless story: hostility, "you're a robot", an exclusion ("my own oil changes"), or price talk
  const STORY_EXCLUSIONS =
    /\b(lying|liar|lie|boring|shut up|machine|robot|bot|scam|fake|my own|myself|without|don t need|dont need|do not need|skip|cheaper|price|cost|money|expensive|afford|pay)\b/;
  // 9.5. A story or comment while Max is explaining (Beats 6-21, where the customer only has to
  // follow along): nothing to answer, so carry on. The rambler in the test batches got "continue, or
  // go over that again?" after every story and never reached the price. Questions, refusals and
  // pushback are not carried on.
  const beatDef = scriptBeats().find((b) => b.id === currentBeatId);
  if (
    currentBeatId >= 6 &&
    currentBeatId <= 21 &&
    (beatDef?.expects ?? "statement") === "statement" &&
    // A real story is long; short remarks ("You sound like a machine") and pushback get their own handling
    words.length >= 10 &&
    !isQuestion(transcript) &&
    !STORY_EXCLUSIONS.test(norm) &&
    !/\b(no|not|don t|dont|didn t|never|can t|cant|won t|wouldn t|isn t|doesn t|stop|wait|but)\b/.test(norm)
  ) {
    return { intent: "agree", topic_beat_ids: [] };
  }

  return { intent: "other", topic_beat_ids: [] };
}

/**
 * Robust affirmative & conversational progression evaluator.
 * Eliminates confusion with preset answers by recognizing any combination of natural affirmations.
 */
export function isAffirmativeOrProgression(norm: string): boolean {
  const words = norm.toLowerCase().replace(/[^a-z0-9 ]/g, " ").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;

  // Never treat avatar script echo as customer affirmative
  if (isAvatarScriptEcho(norm)) return false;

  // Never treat tech check as sales affirmative
  const techCheckPhrases = ["see you", "hear you", "can see", "can hear", "loud and clear"];
  if (techCheckPhrases.some((tcp) => norm.includes(tcp))) return false;

  // Explicit negations are NOT affirmations
  const negationWords = new Set(["no", "not", "dont", "nope", "never", "stop", "wait", "hold"]);
  if (words.some((w) => negationWords.has(w))) return false;

  // Explicit questions asking for information or rates are NOT simple progression
  const nonAffirmativeWords = new Set(["what", "why", "how", "who", "where", "when", "which", "rate", "apr", "cost", "price", "payment", "trade"]);
  if (words.some((w) => nonAffirmativeWords.has(w))) return false;

  // Bare filler words are NOT affirmations
  const bareFillers = new Set(["uh", "um", "hmm", "hm", "whatever", "maybe"]);
  if (bareFillers.has(norm) || (words.length === 1 && bareFillers.has(words[0]))) return false;
  // Trailing hesitation
  if (norm.endsWith(" uh") || norm.endsWith(" um") || norm.endsWith(" hmm")) return false;

  // Backchannel sounds ("mm-hm", "uh-huh", "mhm"). A bare "hm"/"hmm" is doubt and stays excluded above.
  if (/^(m+ ?h+m+|uh ?huh)$/.test(words.join(" "))) return true;

  // Leading reactions and fillers don't change the answer: "wow, okay" and "uh, okay, continue"
  // are judged on what follows them. A reaction on its own ("wow") is not an answer.
  const leadIns = new Set(["uh", "um", "oh", "ah", "wow", "well", "so", "geez", "jeez", "man", "dang", "damn"]);
  let start = 0;
  while (start < words.length - 1 && leadIns.has(words[start])) start++;
  const core = words.slice(start);
  const coreNorm = core.join(" ");

  // If the sentence starts with an affirmative anchor and has no questions/negations:
  const affirmativeAnchors = ["yes", "yeah", "yep", "yup", "yea", "sure", "ok", "okay", "alright", "right", "sounds good", "go on", "go ahead"];
  if (affirmativeAnchors.some((a) => coreNorm === a || coreNorm.startsWith(`${a} `))) {
    return true;
  }

  // Full vocabulary of affirmative & progression tokens
  const affirmativeVocabulary = new Set([
    "yes", "yeah", "yep", "yup", "yea", "sure", "ok", "okay", "k",
    "right", "alright", "all", "good", "sounds", "great", "fine", "cool",
    "continue", "go", "on", "ahead", "proceed", "carry", "moving", "forward",
    "makes", "sense", "understood", "understand", "with", "you",
    "he", "she", "they", "we", "i", "did", "have", "got", "it", "that", "done", "already",
    "drove", "test", "car", "vehicle",
    "definitely", "absolutely", "please", "ready", "set", "perfect", "true", "to", "me",
    "mhm", "mmhmm"
  ]);

  if (core.every((w) => affirmativeVocabulary.has(w))) {
    return true;
  }

  // Common multi-word progression phrases
  const commonPhrases = [
    "go on", "go ahead", "carry on", "sounds good", "makes sense",
    "i understand", "i understood", "with you", "let's do it", "lets do it",
    "all right", "all set", "take your time", "i drove it", "we drove it"
  ];
  if (commonPhrases.some((p) => norm.includes(p))) {
    return true;
  }

  return false;
}

// Longest the remote classifier may take before the turn falls back to hold + L.CLARIFY_LINE
export const LLM_CLASSIFIER_TIMEOUT_MS = 800;

// LLM Classifier using fast model with temperature: 0
export async function classifyWithLLM(
  customerTranscript: string,
  state: CallState
): Promise<ClassificationResult> {
  // Ultra-Fast Fast-Path: Deterministically classify common affirmations, objections, and standard requests in <1ms without remote LLM roundtrip lag
  const fastRuleResult = classifyCustomerInputRuleBased(customerTranscript, state.current_beat, ladderOf(state.dealConfig));
  // AI-first understanding (MAX_UNDERSTANDING=ai): longer replies during Beats 2-21 are read by the AI
  // in context; the rules' answer is the fallback (src/lib/ai-understanding.ts)
  if (extraLLMAllowed() && state.step0_completed && shouldAskAI(customerTranscript, state.current_beat, fastRuleResult.intent)) {
    const beat = scriptBeats().find((b) => b.id === state.current_beat);
    const expects = beat?.expects ?? "statement";
    return understandWithAI({
      transcript: customerTranscript,
      beatId: state.current_beat,
      beatExpects: expects === "consent" ? "yes_no" : expects,
      beatText: beat?.text ?? "",
      lastSpoken: lastSaid(state),
      pendingQuestion: pendingQuestion(state),
      recentTurns: state.recent_turns ?? [],
      ruleResult: fastRuleResult,
    });
  }
  if (fastRuleResult.intent !== "other" || !extraLLMAllowed()) {
    return fastRuleResult;
  }

  const target = llmTarget();
  const apiKey = target?.apiKey;
  if (!apiKey) {
    return fastRuleResult;
  }

  // The provider and model: llmTarget (llm-stream.ts), the one place that chooses them
  const { endpoint, model } = target!;

  const systemPrompt = `You are a strict, ultra-fast intent classification engine for a car dealership finance manager call.
Output ONLY valid JSON with keys "intent" and "topic_beat_ids".
The LLM never writes sales dialogue. Only classify.

Intents:
- "agree": Customer affirms, agrees, says yes/yeah/ok/sure/makes sense/go on/sounds good, or answers affirmatively.
- "no": Customer says no or disagrees ("no", "not really").
- "question_in_script": Customer asks a question answered by vehicle warranty/protection script topics (coverage, wear and tear, repair costs, tires, oil changes).
- "question_out_of_script": Customer asks a question outside warranty/protection (e.g. APR, loan interest rate, trade-in, dealer doc fee).
- "price_ask": Customer asks what it costs, the price, or daily/monthly payment.
- "garbled": Inaudible, empty, or unintelligible words.
- "repeat_request": Customer asks Max to repeat or re-explain what he just said ("say that again", "what did you say?", "what does that mean?", "what do you mean?", "can you explain that?", "I don't understand", "i don't get it").
- "restart_request": Customer asks to restart from the very beginning.
- "human_request": Customer asks for a human manager or real person.
- "ai_question": Customer asks if Max is an AI / robot / real person.
- "pause_request": Customer asks to hold on, pause, or take a moment.
- "overwhelmed": Customer asks Max to slow down or expresses information overload.
- "compliment": Customer compliments the vehicle, features, or experience.
- "customer_frustrated": Customer expresses impatience, anger, or complaints about wait times or paperwork.
- "customer_anxious": Customer expresses fear, anxiety, hesitation, or doubt about making a mistake or hidden costs.
- "identity_question": Customer asks who Max is, what his name is, or who they are speaking with.
- "vehicle_discrepancy": Customer states they are buying a different car (e.g. Maybach, BMW) or that the Mazda CX-5 is the wrong vehicle.
- "manufacturer_vs_dealer": Customer asks whether this protection is from the manufacturer or dealer, or whether they should buy a new warranty from the manufacturer.
- "language_request": Customer speaks, or asks to continue in, a language other than English ("puedo hablar en español?").
- "why_asking": Customer asks why Max keeps asking the same question ("why do you keep asking me that?").
- "other": Off-topic greeting or comment.

Topic Beat IDs:
If question_in_script:
- warranty overview: [6]
- wear and tear: [8, 9, 10]
- parts and repair labor costs: [13, 14, 15]
- bumper to bumper VSC coverage: [16]
- tires and wheels: [17]
- scheduled maintenance: [18]
Otherwise: []`;

  const userMessage = JSON.stringify({
    current_beat: state.current_beat,
    last_spoken_text: state.last_spoken_text,
    customer_transcript: customerTranscript,
  });

  // Hard cap: dead air hurts more than a re-ask, so a slow classifier falls back to hold + clarify
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LLM_CLASSIFIER_TIMEOUT_MS);
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userMessage },
        ],
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      return { ...fastRuleResult, usedLLM: true };
    }

    const data = await res.json();
    const raw = data.choices?.[0]?.message?.content || "{}";
    const cleaned = raw.replace(/```json/gi, "").replace(/```/g, "").trim();
    const parsed = JSON.parse(cleaned);

    return {
      intent: parsed.intent || "other",
      topic_beat_ids: Array.isArray(parsed.topic_beat_ids) ? parsed.topic_beat_ids : [],
      usedLLM: true,
    };
  } catch (err) {
    if (controller.signal.aborted) {
      console.warn(`[beat-controller] LLM classifier exceeded ${LLM_CLASSIFIER_TIMEOUT_MS}ms, holding with the clarify line`);
      return { intent: "classifier_timeout", topic_beat_ids: [], usedLLM: true, timedOut: true };
    }
    console.warn("[beat-controller] LLM classification error, falling back to rule-based:", err);
    return { ...fastRuleResult, usedLLM: true };
  } finally {
    clearTimeout(timer);
  }
}

// Step 0 Dynamic Rapport Generator (CONTEXT_RULES.md Stage 0 & Step 1)
const STEP_0_LISTENING_REPLY = "I'm listening, please go ahead.";

// The Step 0 opener: short opener, a pause, then the check-in question (lands within ~6 s)
/** The Step 0 opener, from the call's lines */
export const step0Opening = () => formatSpeechText(`${L.STEP_0_OPENER_LINE.replace(/\.$/, "")}... ${L.STEP_0_CHECKIN_LINE}`);
export const STEP_0_OPENING = step0Opening();

export async function generateStep0Turn(
  customerTranscript: string,
  step0Turns: number,
  dealConfig = DEFAULT_DEAL_CONFIG,
  opts: { introduced?: boolean; fillerReasked?: boolean } = {}
): Promise<{ text: string; moveToBeat1: boolean; reasked?: boolean }> {
  const norm = customerTranscript.toLowerCase().replace(/[^a-z0-9 ]/g, " ").trim();
  const isTechAck =
    norm.includes("see you") ||
    norm.includes("hear you") ||
    norm.includes("loud and clear") ||
    norm.includes("can see") ||
    norm.includes("can hear") ||
    norm === "yes" ||
    norm === "yeah" ||
    norm === "yep" ||
    norm === "sure" ||
    norm === "i can" ||
    norm === "alright" ||
    norm === "all right" ||
    norm === "fine";

  // Prevent avatar echo from advancing Step 0 into Beat 1
  if (isAvatarScriptEcho(customerTranscript)) {
    console.warn(`[beat-controller] Step 0 detected avatar script echo: "${customerTranscript}". Staying on Step 0.`);
    return { text: L.STEP_0_CHECKIN_LINE, moveToBeat1: false };
  }

  // Check tech issues first
  const isTechIssue =
    norm.includes("cant see") ||
    norm.includes("can t see") ||
    norm.includes("cannot see") ||
    norm.includes("can not see") ||
    norm.includes("cant hear") ||
    norm.includes("can t hear") ||
    norm.includes("cannot hear") ||
    norm.includes("screen is black") ||
    norm.includes("no video") ||
    norm.includes("no audio");

  if (isTechIssue) {
    return {
      text: L.TECH_ISSUE_LINE,
      moveToBeat1: false,
    };
  }

  // "Sorry, what? I didn't catch that." is not an answer: ask the Step 0 question again
  const didntCatch =
    /\b(didn t catch|didnt catch|did not catch|didn t hear|didnt hear|did not hear|sorry what|say that again|say again|come again|pardon|repeat that|what did you say|one more time)\b/.test(norm) ||
    /^(what|sorry|huh|excuse me)$/.test(norm);
  if (didntCatch) return { text: step0Turns <= 1 ? L.STEP_0_GREETING : L.STEP_0_CHECKIN_LINE, moveToBeat1: false };

  const isSalesAsk =
    (norm.includes("sales") &&
      (norm.includes("call") ||
        norm.includes("score") ||
        norm.includes("pitch") ||
        norm.includes("or not") ||
        norm.includes("is this") ||
        norm.includes("are you"))) ||
    norm.includes("sales call") ||
    norm.includes("sales pitch") ||
    norm.includes("sell me") ||
    norm.includes("selling me") ||
    norm.includes("trying to sell") ||
    norm.includes("selling something") ||
    norm.includes("selling");

  // Every Step 0 answer ends by asking the Step 0 question again (the check-in, never the whole opener)
  const step0Question = L.STEP_0_CHECKIN_LINE;

  if (isSalesAsk) {
    return { text: `${L.SALES_CALL_LINE} ${step0Question}`, moveToBeat1: false };
  }

  // Turn 1, live call 1ee5181b: "Who's this?" got the congratulations script with no identification.
  // Answer who Max is first, then continue with the Step 0 line (without its own "I'm Max" sentence).
  if (step0Turns <= 1) {
    const asksWho =
      /\b(who s this|whos this|who is this|who are you|who am i talking to|who is speaking)\b/.test(norm) ||
      norm === "what is this" ||
      norm === "what s this" ||
      norm === "whats this" ||
      norm === "who";
    if (asksWho) {
      return { text: `${L.IDENTITY_LINE} ${step0Opening().replace(/^Awesome, great/, "Great")}`, moveToBeat1: false };
    }
    // "Can you hear me?" before answering: acknowledge, then repeat the tech check
    if (/\bcan you (hear|see) me\b/.test(norm)) {
      return { text: `${L.TECH_CHECK_ACK_LINE} ${L.STEP_0_GREETING}`, moveToBeat1: false };
    }
  }

  // Turn 1: customer confirmed audio/video ("i can see you", "yes", etc.)
  // Build rapport & deliver formal greeting asking how their experience was
  if (step0Turns <= 1) {
    return { text: step0Opening(), moveToBeat1: false };
  }

  // Turn 2+: Check if customer is asking a question or interrupting BEFORE giving a rapport answer
  const isIdentityAsk =
    norm.includes("who are you") ||
    norm.includes("who is this") ||
    norm.includes("whos this") ||
    norm.includes("who am i") ||
    norm.includes("whats your name") ||
    norm.includes("what is your name") ||
    norm.includes("who you") ||
    norm === "who";

  const isWaitingOrRushed =
    norm.includes("wait") ||
    norm.includes("hour") ||
    norm.includes("hurry") ||
    norm.includes("waste") ||
    norm.includes("rush") ||
    norm.includes("appointment");

  if (isIdentityAsk) {
    if (isWaitingOrRushed) {
      return {
        text: `I'm Max, your digital finance manager today. I completely apologize for the long wait—that is way too long, so I'm going to make this fast, crisp, and direct so you can get on the road. ${step0Question}`,
        moveToBeat1: false,
      };
    }
    return {
      text: `I'm Max, your digital finance manager today! I handle all your paperwork, title details, and warranty options before you drive off in your new car. ${step0Question}`,
      moveToBeat1: false,
    };
  }

  const isCallPurposeAsk =
    norm.includes("what is this about") ||
    norm.includes("whats this about") ||
    norm.includes("why are we doing this") ||
    norm.includes("what is this for") ||
    norm.includes("whats this for") ||
    norm.includes("why am i here") ||
    norm.includes("what are we doing") ||
    norm.includes("what is this call") ||
    (norm.includes("call") && norm.includes("for"));

  if (isCallPurposeAsk) {
    return {
      text: `Every buyer meets with finance before delivery to verify paperwork, registration details, and review factory warranty coverage. ${step0Question}`,
      moveToBeat1: false,
    };
  }

  const isAiAsk =
    norm.includes("are you real") ||
    norm.includes("are you ai") ||
    norm.includes("are you a robot") ||
    norm.includes("is this ai") ||
    norm.includes("real person");

  if (isAiAsk) {
    return {
      text: `I'm an AI digital finance manager, built to make your paperwork fast, clear, and transparent! ${step0Question}`,
      moveToBeat1: false,
    };
  }

  const isPauseAsk =
    /\b(changed my mind|change my mind|don t want to continue|dont want to continue|do not want to continue|never mind|nevermind)\b/.test(norm) ||
    norm.includes("let me tell you") ||
    norm.includes("listen to me") ||
    norm.includes("wait a second") ||
    norm.includes("wait a minute") ||
    norm.includes("hold on") ||
    norm === "wait" ||
    norm === "stop";

  if (isPauseAsk) {
    return {
      text: STEP_0_LISTENING_REPLY,
      moveToBeat1: false,
    };
  }

  // A bare filler ("hmm", "uh") is not an answer: re-ask the check-in once, never claim it went well
  const isFiller = /^((h+m+|uh+|um+|er+|ah+|eh|mm+|mhm|uh huh|well|so|oh)\s*)+$/.test(norm);
  if (isFiller && !opts.fillerReasked) return { text: L.STEP_0_CHECKIN_LINE, moveToBeat1: false, reasked: true };

  // Only a clearly good answer gets "glad to hear that". "not bad" / "no complaints" count as good.
  const softened = norm.replace(/\bnot (too |that |so )?bad\b|\bno complaints\b/g, "fine");
  // Hostile toward Max or the dealership: always the sorry line
  const isHostile =
    /\b(don t trust|dont trust|do not trust|not trust|upsell\w*|scam\w*|rip ?off|ripped off|hate|angry|mad|pissed|furious|ridiculous|stupid|garbage|crap|rude|pushy|liars?|lying|are you listening|not listening|you re not listening)\b/.test(softened) ||
    /\bnot (good|great|happy|impressed|very good|so good|great so far)\b/.test(softened);
  // Unhappy words, which in a happy ramble are about something else ("great, but the traffic was bad")
  const isUnhappy = /\b(terrible|awful|horrible|bad|worst|sucks?|sucked|disappoint\w*|frustrat\w*|annoy\w*)\b/.test(softened);
  const isPositive =
    /\b(good|great|fine|ok|okay|alright|all right|nice|smooth|easy|excellent|wonderful|fantastic|amazing|awesome|perfect|love|loved|happy|pleasant|helpful|friendly|decent|cool|went well|so far so good|yes|yeah|yep)\b/.test(softened);

  // A lone word that says nothing about the experience ("There", "Can", "Are"): a recognition
  // fragment. Ask again once, like a filler, instead of "Thanks for sharing that" and moving on.
  if (!opts.fillerReasked && norm.split(" ").length === 1 && !isPositive && !isHostile && !isUnhappy) {
    return { text: L.STEP_0_CHECKIN_LINE, moveToBeat1: false, reasked: true };
  }

  // Explicit hurry about THIS call. "The drive over took forever because of the traffic" is not one.
  const isHurry =
    /\b(in a hurry|hurry up|hurry this up|how long (is|will) this (going to |gonna )?take|how long does this take|i don t have (much )?time|i dont have (much )?time|no time for this|get to the point|cut to the chase|make it (brief|quick|fast)|get this over)\b/.test(norm);
  // A complaint about waiting, with nothing positive in it ("I've been sitting here for three hours")
  const isWaitComplaint =
    !isPositive && /\b(wait\w*|hours?|forever|long time|sitting here|been here|waste|rush\w*|appointment|move on)\b/.test(norm);

  const isAnxious =
    norm.includes("scared") ||
    norm.includes("nervous") ||
    norm.includes("anxious") ||
    norm.includes("doubt") ||
    norm.includes("worried") ||
    norm.includes("first time") ||
    norm.includes("hesitant");

  // Excitement about the car itself ("amazing"/"awesome" may be about the salesman: just positive)
  const isExcited =
    norm.includes("so excited") ||
    norm.includes("love it") ||
    norm.includes("love the car") ||
    norm.includes("best experience") ||
    norm.includes("thrilled") ||
    norm.includes("pumped");

  let transitionLine = L.STEP_0_TRANSITION_LINE;
  const valueTimeLine = "Understood, I value your time and will keep this crisp, direct, and straight to the point.";
  if (isHostile || (isUnhappy && !isPositive)) {
    transitionLine = L.STEP_0_TRANSITION_LINE.replace("Glad to hear that!", L.STEP_0_SORRY_LINE);
  } else if (isHurry) {
    transitionLine = L.STEP_0_TRANSITION_LINE.replace("Glad to hear that!", valueTimeLine);
  } else if (isAnxious) {
    transitionLine = L.STEP_0_TRANSITION_LINE.replace(
      "Glad to hear that!",
      "I completely understand—buying a car is a big decision, so we'll take it one step at a time with zero pressure."
    );
  } else if (isExcited) {
    transitionLine = L.STEP_0_TRANSITION_LINE.replace(
      "Glad to hear that!",
      "I love that excitement! That new car is an absolute blast to drive!"
    );
  } else if (isPositive) {
    transitionLine = L.STEP_0_TRANSITION_LINE.replace(
      "Glad to hear that!",
      "Awesome, so glad to hear that! Our team works really hard to take care of our customers."
    );
  } else if (isWaitComplaint) {
    transitionLine = L.STEP_0_TRANSITION_LINE.replace("Glad to hear that!", valueTimeLine);
  } else {
    transitionLine = L.STEP_0_TRANSITION_LINE.replace("Glad to hear that!", L.STEP_0_NEUTRAL_ACK_LINE);
  }

  // The opener no longer introduces Max; do it once here unless he already answered "who are you?"
  if (!opts.introduced) transitionLine = transitionLine.replace("Now before I start", `${L.STEP_0_INTRO_LINE} Now before I start`);

  return {
    text: formatSpeechText(transitionLine),
    moveToBeat1: true,
  };
}

/**
 * Dynamic off-script responder with strict negative constraints.
 * Generates a concise, polite 1-sentence answer for general/dealership questions.
 *
 * Strict Negative Constraints:
 * 1. NO PRICING OR RATE PROMISES: NEVER state, quote, estimate, or promise interest rates (APR),
 *    monthly payments, loan term/duration, down payment, trade-in value, taxes, or discounts.
 * 2. If the user asks about financing terms, interest rates, monthly payment, down payment, or trade-in value,
 *    MUST defer to human colleague using L.OUT_OF_SCRIPT_LINE.
 * 3. Max length: 1 single sentence, max 20 words.
 * 4. Zero filler words ("Sure", "Awesome", "Great question", "Got it", "Of course").
 * 5. If response violates constraints (e.g. mentions $, %, rate, apr, payment), immediately fallback to L.OUT_OF_SCRIPT_LINE.
 */
export async function generateConstrainedOffScriptResponse(
  customerTranscript: string,
  state: CallState
): Promise<string> {
  const norm = customerTranscript.toLowerCase();

  // Hard safety filter: If asking about financial/rates/trade-in/payments, immediately use L.OUT_OF_SCRIPT_LINE
  const financialKeywords = [
    "rate",
    "apr",
    "interest",
    "monthly payment",
    "payment",
    "down payment",
    "trade in",
    "trade-in",
    "credit score",
    "loan term",
    "discount",
    "rebate",
    "invoice",
    "msrp",
  ];

  if (financialKeywords.some((kw) => norm.includes(kw))) {
    return L.OUT_OF_SCRIPT_LINE;
  }

  const target = llmTarget();
  const apiKey = target?.apiKey;
  if (!apiKey) {
    return "";
  }

  // The provider and model: llmTarget (llm-stream.ts), the one place that chooses them
  const { endpoint, model } = target!;

  const systemPrompt = `You are Max, an authoritative, polite Digital Finance Manager at a car dealership.
The customer asked an off-script question during their finance paperwork review.
Respond with EXACTLY ONE short, authoritative sentence (max 20 words) answering or acknowledging their question directly.

STRICT CONSTRAINTS:
- You have full authority to handle the deal. NEVER refer to a "colleague", "coworker", or "taking a note".
- NEVER tell the customer to "finish your question", "finish your sentence", or "could you please finish". If their statement is a fragment or incomplete, simply acknowledge politely ("Understood, please go ahead") or answer directly.
- NEVER quote, promise, or discuss specific interest rates (APR), monthly payments, loan terms, down payments, discounts, or trade-in values.
- NEVER make mechanical warranty guarantees beyond the manufacturer paperwork.
- NO filler words (do NOT start with "Sure", "Awesome", "Great question", "Got it", "Certainly", "Of course").
- Keep it natural, confident, direct, and under 20 words.
- Output ONLY the exact sentence to speak, no quotes, no markdown.`;

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: 60,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: `Customer asked: "${customerTranscript}"` },
        ],
      }),
    });

    if (!res.ok) {
      return "";
    }

    const data = await res.json();
    let reply = (data.choices?.[0]?.message?.content || "").trim();
    reply = formatSpeechText(reply);

    // Safety checks against rate/price promises or scolding in output
    const replyNorm = reply.toLowerCase();
    if (
      replyNorm.includes("finish your question") ||
      replyNorm.includes("complete your question") ||
      replyNorm.includes("finish your sentence") ||
      replyNorm.includes("could you please finish")
    ) {
      return "I understand, please go ahead.";
    }

    if (
      !reply ||
      replyNorm.includes("$") ||
      replyNorm.includes("%") ||
      replyNorm.includes("percent") ||
      replyNorm.includes(" apr") ||
      replyNorm.includes("interest rate") ||
      replyNorm.includes("per month") ||
      replyNorm.includes("a month")
    ) {
      return L.OUT_OF_SCRIPT_LINE;
    }

    return reply;
  } catch (err) {
    console.warn("[beat-controller] Dynamic off-script generation error, falling back to empty:", err);
    return "";
  }
}

/**
 * Out-of-script turn: answer only from the approved knowledge base and hold the current beat.
 * Never advances the script and never stops the call (there is no human escalation).
 */
async function handleGroundedTurn(
  customerTranscript: string,
  state: CallState,
  currentBeat: Beat,
  metrics?: TurnMetrics,
  skipQuestionGate = false
): Promise<{ text: string; beatType: "wait" | "continue" | "stop"; toolCalls: Array<{ name: string; args: Record<string, any> }> }> {
  if (!skipQuestionGate && !looksLikeQuestion(customerTranscript)) {
    return { text: L.CLARIFY_LINE, beatType: "wait", toolCalls: [] };
  }
  const normQ = customerTranscript.toLowerCase();
  const financial = ["rate", "apr", "interest", "monthly payment", "payment", "down payment", "trade in", "trade-in", "credit score", "loan term", "discount", "rebate", "invoice", "msrp"];
  if (financial.some((kw) => normQ.includes(kw))) {
    return { text: `${L.OUT_OF_SCRIPT_LINE} ${L.CLARIFY_LINE}`, beatType: "wait", toolCalls: [] };
  }
  const result = await answerFromKnowledgeBase(customerTranscript);
  if (metrics && result.usedLLM) metrics.usedLLM = true;
  if (result.kind === "answer") {
    state.ungrounded_count = 0;
    const bridge = "Now, back to where we were.";
    if (state.sentence_index !== undefined && state.sentence_index > 0) {
      const fullUtterance = getFullBeatUtterance(currentBeat, state.dealConfig, state);
      const sentences = splitIntoSentences(fullUtterance);
      if (state.sentence_index < sentences.length) {
        const remaining = sentences.slice(state.sentence_index).join(" ");
        state.sentence_index = undefined;
        return { text: `${result.text} ${bridge} ${remaining}`, beatType: "wait", toolCalls: [] };
      }
    }
    const checkIn = getBeatCheckInQuestion(currentBeat);
    return { text: `${result.text} ${bridge} ${checkIn}`, beatType: "wait", toolCalls: [] };
  }
  state.ungrounded_count = (state.ungrounded_count || 0) + 1;
  console.warn(
    "[beat-controller] UNANSWERED_QUESTION",
    JSON.stringify({ beat: currentBeat.id, q: customerTranscript, in_a_row: state.ungrounded_count })
  );
  return { text: `${L.UNKNOWN_QUESTION_LINE} ${L.CLARIFY_LINE}`, beatType: "wait", toolCalls: [] };
}

// -----------------------------------------------------------------------------
// MAIN CONTROLLER DECISION FUNCTION
// Evaluates customer input against current call state and outputs exact text to speak
// -----------------------------------------------------------------------------
export interface TurnOptions {
  /**
   * Streaming: called once with Max's first sentences as soon as they are written and have passed the
   * "adds nothing new" checks, so the avatar can start speaking. The decision's text starts with them.
   */
  onEarly?: (text: string) => void;
}

/** The engine for a call: its own setting (the prompt lab), else MAX_MODE (native by default) */
export function engineOf(dealConfig: DealConfig): "native" | "free" | "script" {
  if (dealConfig.engine) return dealConfig.engine;
  return isNativeEnabled() ? "native" : isFreeAIEnabled() ? "free" : "script";
}

export async function processControllerTurn(
  sessionId: string,
  customerTranscript: string,
  dealConfig = DEFAULT_DEAL_CONFIG,
  mockClassification?: ClassificationResult,
  opts: TurnOptions = {}
): Promise<ControllerDecision> {
  return inCall(sessionId, dealConfig, () => processControllerTurnIn(sessionId, customerTranscript, dealConfig, mockClassification, opts));
}

async function processControllerTurnIn(
  sessionId: string,
  customerTranscript: string,
  dealConfig: DealConfig,
  mockClassification: ClassificationResult | undefined,
  opts: TurnOptions
): Promise<ControllerDecision> {
  let early: string | undefined;
  const onEarly = opts.onEarly
    ? (t: string) => {
        if (early) return;
        early = t;
        opts.onEarly!(t);
      }
    : undefined;
  let decision: ControllerDecision;

  const engine = engineOf(activeStates.get(sessionId)?.dealConfig ?? dealConfig);
  if (engine === "native" && !mockClassification) {
    // Prompt-native (MAX_MODE=native): the prompt runs the call; a failed turn gets a neutral line
    decision = await processNativeTurn(sessionId, customerTranscript, dealConfig, onEarly);
  } else if (engine === "free" && !mockClassification) {
    // Free AI (MAX_MODE=free): the AI runs the call; a turn it cannot do safely goes to the script
    const free = await processFreeTurn(sessionId, customerTranscript, dealConfig, onEarly);
    if ("decision" in free) decision = free.decision;
    else {
      // Part of the reply is already being spoken: the script answers at once, without more AI calls
      decision = early
        ? await withoutExtraLLM(() => processScriptedTurn(sessionId, customerTranscript, dealConfig, undefined, { skipSpeech: true }))
        : await processScriptedTurn(sessionId, customerTranscript, dealConfig);
      decision.metrics = { ...decision.metrics!, mode: "script", freeReason: free.reason, freeMs: free.ms, freeAttempts: free.attempts };
      if (early) keepEarlyPrefix(decision, early);
      pushFree(decision.state, customerTranscript, decision.textToSpeak);
      syncFreeFromScript(decision.state);
      console.log(JSON.stringify({ event: "free_ai_fallback", sessionId, reason: free.reason, beat: decision.beatId }));
    }
  } else if (!mockClassification && isAIFirstEnabled() && isAISpeechEnabled()) {
    // Option C in one AI call when the AI has to read the reply; otherwise the usual path
    decision =
      (await combinedTurn(sessionId, customerTranscript, dealConfig, onEarly)) ??
      (await processScriptedTurn(sessionId, customerTranscript, dealConfig, undefined, { onEarly }));
  } else {
    decision = await processScriptedTurn(sessionId, customerTranscript, dealConfig, mockClassification, { onEarly });
  }
  if (early) {
    keepEarlyPrefix(decision, early);
    decision.earlyText = early;
  }
  return decision;
}

/**
 * The early part was already spoken: whatever came after (the AI's words, or the approved line when
 * the whole reply failed a check) must follow it, and the call's records must say what was spoken.
 */
function keepEarlyPrefix(decision: ControllerDecision, early: string): void {
  if (decision.textToSpeak.startsWith(early)) return;
  const before = decision.textToSpeak;
  decision.textToSpeak = `${early} ${before}`;
  const st = decision.state;
  const last = st.recent_turns?.at(-1);
  if (last && last.max === before) last.max = decision.textToSpeak;
  if (st.last_said && st.last_said.said === before) st.last_said.said = decision.textToSpeak;
}

// -----------------------------------------------------------------------------
// OPTION C IN ONE AI CALL (MAX_UNDERSTANDING=ai + MAX_SPEECH=ai): the controller lists the approved
// line every possible meaning leads to; one AI call picks the meaning and words that line
// (src/lib/ai-reply.ts). Used only on turns the AI would have to read (shouldAskAI).
// -----------------------------------------------------------------------------
async function combinedTurn(
  sessionId: string,
  customerTranscript: string,
  dealConfig: DealConfig,
  onEarly?: (text: string) => void
): Promise<ControllerDecision | null> {
  const state = getOrCreateCallState(sessionId, dealConfig);
  if (!state.step0_completed || state.is_stopped) return null;
  const rules = classifyCustomerInputRuleBased(customerTranscript, state.current_beat, ladderOf(state.dealConfig));
  if (!shouldAskAI(customerTranscript, state.current_beat, rules.intent)) return null;
  const beat = scriptBeats().find((b) => b.id === state.current_beat);
  const expects = beat?.expects ?? "statement";
  const beatExpects = expects === "consent" ? "yes_no" : expects;

  const tPlan = Date.now();
  const options = await planReplyOptions(sessionId, customerTranscript, dealConfig, beatExpects);
  const planMs = Date.now() - tPlan;
  const facts = factsFor({ customer: customerTranscript, draft: "", intent: "", recentTurns: [] });
  const outcome = await understandAndSpeak(
    {
      transcript: customerTranscript,
      beatId: state.current_beat,
      beatExpects,
      lastSpoken: lastSaid(state),
      pendingQuestion: pendingQuestion(state),
      recentTurns: state.recent_turns ?? [],
      options,
      facts,
    },
    onEarly
  );

  if (!outcome.ok) {
    // The rules decide and the approved line is said word for word: never a second AI call
    const d = await withoutExtraLLM(() => processScriptedTurn(sessionId, customerTranscript, dealConfig, undefined, { skipSpeech: true }));
    d.metrics = { ...d.metrics!, understanding: "rules", aiReason: outcome.reason, combined: true, planMs, speechMs: outcome.ms, speech: "script", speechReason: outcome.reason };
    console.log(`[beat-controller] combined AI call not used (${outcome.reason}, ${outcome.ms} ms), Beat ${d.metrics.beatBefore} -> ${d.beatId}`);
    return d;
  }

  const { header } = outcome;
  const cls = meaningToClassification(header.meaning, beatExpects, header.option.topics)!;
  const aiReason = `${header.meaning} (${header.confidence}): ${header.reason}`;
  const d = await withoutExtraLLM(() =>
    processScriptedTurn(sessionId, customerTranscript, dealConfig, { ...cls, usedLLM: true, source: "ai", aiReason }, {
      preset: { draft: header.option.draft, text: outcome.text, speech: outcome.speech, speechReason: outcome.speechReason, early: outcome.early, ms: outcome.ms },
    })
  );
  d.metrics = { ...d.metrics!, combined: true, planMs, classifierMs: 0 };
  console.log(
    `[beat-controller] combined AI call: ${aiReason}; speech=${d.metrics.speech} (${d.metrics.speechReason}), ${outcome.ms} ms + plan ${planMs} ms, Beat ${d.metrics.beatBefore} -> ${d.beatId}`
  );
  return d;
}

/** The approved line each possible meaning would lead to, worked out on copies of the call (no AI) */
async function planReplyOptions(
  sessionId: string,
  customerTranscript: string,
  dealConfig: DealConfig,
  beatExpects: "statement" | "yes_no" | "open"
): Promise<ReplyOption[]> {
  const base = getOrCreateCallState(sessionId, dealConfig);
  const variants: Array<{ meaning: Meaning; topics: number[] }> = [];
  for (const m of Object.keys(MEANINGS) as Meaning[]) {
    if (m === "ending_call") continue;
    if (m === "coverage_question") for (const g of COVERAGE_TOPIC_GROUPS) variants.push({ meaning: m, topics: g.beats });
    else variants.push({ meaning: m, topics: [] });
  }
  const byDraft = new Map<string, ReplyOption>();
  for (const v of variants) {
    const cls = meaningToClassification(v.meaning, beatExpects, v.topics)!;
    const tmp = `${sessionId}::plan::${v.meaning}:${v.topics.join("-")}:${Math.random().toString(36).slice(2, 8)}`;
    activeStates.set(tmp, cloneState(base));
    try {
      const d = await withoutExtraLLM(
        () => processScriptedTurn(tmp, customerTranscript, dealConfig, { ...cls, source: "ai" }, { skipSpeech: true }),
        { quiet: true }
      );
      const locked = !shouldSpeakWithAI({
        intent: d.intent,
        beatBefore: base.current_beat,
        beatAfter: d.beatId,
        beatType: d.beatType,
        isScriptComplete: d.isScriptComplete,
        draft: d.textToSpeak,
      });
      const key = `${locked}|${d.textToSpeak}`;
      const existing = byDraft.get(key);
      if (existing) {
        if (!existing.meanings.includes(v.meaning)) existing.meanings.push(v.meaning);
      } else byDraft.set(key, { id: "", meanings: [v.meaning], topics: v.topics, draft: d.textToSpeak, locked });
    } finally {
      activeStates.delete(tmp);
    }
  }
  return [...byDraft.values()].map((o, i) => ({ ...o, id: String.fromCharCode(65 + (i % 26)) + (i >= 26 ? String(i) : "") }));
}

// -----------------------------------------------------------------------------
// FREE AI (Option D, MAX_MODE=free): the AI runs the whole call from the full script and the facts.
// Code still enforces the price ladder, the facts and the disclosure (src/lib/free-ai.ts).
// -----------------------------------------------------------------------------
/** The recording disclosure the AI must say word for word (TXM's own words, in Max's voice) */
export const FREE_DISCLOSURE =
  "This transaction is recorded audio and video, and I'm required by law to go over everything with you before you sign any paperwork, to make sure you understand.";
const plain = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** The recording disclosure was said: the demo's key phrase, or a dealership's disclosure word for word */
const saysDisclosure = (t: string) => (currentContent().builtIn ? /recorded audio and video/i.test(t) : plain(t).includes(plain(callDisclosure())));

function freeScript(dealConfig: DealConfig) {
  const beats = scriptBeats().map((b) => ({ id: b.id, text: formatSpeechText(renderBeatText(b, dealConfig)) }));
  const facts = approvedFacts()
    .map((f) => `- ${f.topic}: ${f.answer}`)
    .join("\n");
  const vehicle = `${dealConfig.vehicle_year} ${dealConfig.vehicle_make} ${dealConfig.vehicle_model}`.trim();
  return { beats, facts, vehicle, disclosure: currentContent().builtIn ? FREE_DISCLOSURE : callDisclosure(), ladder: ladderOf(dealConfig) };
}

function freeHistory(state: CallState): ChatMessage[] {
  return (state.free_history ??= [{ role: "assistant", content: greetingOf(state.dealConfig) }]);
}
/** Max's first line: the agent's greeting (portal Agent page), else the built-in one */
export function greetingOf(dealConfig: DealConfig): string {
  return agentSettings(dealConfig.agent).greeting || L.STEP_0_GREETING;
}
/** Record a turn in the AI's view of the call (also when the script or a reprompt took a turn) */
function pushFree(state: CallState, customer: string, max: string): void {
  const h = freeHistory(state);
  if (customer) h.push({ role: "user", content: customer });
  h.push({ role: "assistant", content: max });
  if (h.length > 60) h.splice(0, h.length - 60);
}
/** After the script took a turn, free mode carries on from where the script left the call */
function syncFreeFromScript(state: CallState): void {
  if (state.current_beat >= 1 && (state.free_history ?? []).some((m) => m.role === "assistant" && saysDisclosure(m.content))) {
    state.free_disclosure_given = true;
  }
  if (state.current_beat >= PRICE_BEAT) {
    const offered = priceAtStage(ladderOf(state.dealConfig), state.concession_stage);
    state.free_lowest_offer = Math.min(state.free_lowest_offer ?? offered, offered);
  }
}

async function processFreeTurn(
  sessionId: string,
  customerTranscript: string,
  dealConfig: DealConfig,
  onEarly?: (text: string) => void
): Promise<{ decision: ControllerDecision } | { reason: string; ms: number; attempts: number }> {
  const t0 = Date.now();
  const state = getOrCreateCallState(sessionId, dealConfig);
  // After the call has ended every turn gets the fixed closing line, from the script
  if (state.is_stopped) return { reason: "call ended: fixed closing line", ms: 0, attempts: 0 };
  // A lone fragment ("oh", "I") is not an answer: the script asks the customer to say it again
  if (state.step0_completed && isLoneFragment(customerTranscript)) return { reason: "fragment: the script asks again", ms: 0, attempts: 0 };
  const beatBefore = state.current_beat;
  const atPrice = beatBefore >= PRICE_BEAT && !state.package_declined && !state.finalize_confirmed;
  const pushback = atPrice && isPricePushback(customerTranscript);
  // At the floor, a refusal after the final choice ("$3 a day, or keep your factory warranty?") is the
  // customer's decision: the script keeps the factory warranty and moves to the paperwork
  const ladder = ladderOf(state.dealConfig);
  if (pushback && state.free_lowest_offer === floorOf(ladder) && state.floor_decision_asked) {
    return { reason: "declined at the floor: the script closes it", ms: 0, attempts: 0 };
  }
  const script = freeScript(state.dealConfig);
  const corpus = `${script.beats.map((b) => b.text).join(" ")} ${script.facts} ${script.vehicle} ${L.STEP_0_GREETING}`;
  const outcome = await runFreeTurn({
    system: buildFreeSystemPrompt(script, state.dealConfig.free_prompt),
    history: freeHistory(state),
    customer: customerTranscript,
    guard: {
      corpus,
      beatBefore,
      lowestOffered: state.free_lowest_offer,
      ladder,
      refusedPrice: pushback,
      customerSaid: [...freeHistory(state).filter((m) => m.role === "user").map((m) => m.content), customerTranscript].join(" "),
      recentMax: freeHistory(state).filter((m) => m.role === "assistant").slice(-2).map((m) => m.content),
      earlierMax: freeHistory(state).filter((m) => m.role === "assistant").map((m) => m.content),
      customerRefused: isPlainNo(customerTranscript.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim()),
      repeatable: [script.disclosure],
    },
    where: callStateNote({ beat: beatBefore, disclosureGiven: Boolean(state.free_disclosure_given), lowestOffered: state.free_lowest_offer }),
  }, onEarly);
  if (!outcome.ok) return { reason: outcome.reason, ms: outcome.ms, attempts: outcome.attempts };

  const { reply, prices } = outcome;
  let say = reply.say;
  // Where the call is now: never back, never past the disclosure without it, the price beats once a price is said
  let beat = Math.max(beatBefore, reply.beat);
  if (prices.length) beat = Math.max(beat, PRICE_BEAT);
  if (!state.free_disclosure_given) {
    if (saysDisclosure(say)) {
      state.free_disclosure_given = true;
      beat = 1;
    } else if (beat >= 1) {
      // Moved on without the disclosure: say it now, word for word, and wait for the okay
      say = `${say} ${getFullBeatUtterance(scriptBeats().find((b) => b.id === 1)!, state.dealConfig, state)}`;
      state.free_disclosure_given = true;
      beat = 1;
    }
  }
  beat = Math.min(beat, LAST_BEAT);

  // Panels for the beats reached, and the price bookkeeping (shared with the script if it takes a turn)
  let toolCalls: ControllerDecision["toolCalls"] = [];
  for (let b = beatBefore + 1; b <= beat; b++) toolCalls.push(...getBeatToolCalls(b, ladderOf(state.dealConfig)).filter((c) => c.name !== "show_payment_breakdown"));
  if (prices.length) {
    const lowest = Math.min(...prices, state.free_lowest_offer ?? Infinity);
    state.free_lowest_offer = lowest;
    state.negotiated_price_so_far = lowest;
    state.concession_stage = stageOfPrice(ladderOf(state.dealConfig), lowest);
    toolCalls = [...toolCalls, { name: "show_payment_breakdown", args: { daily_rate: Math.min(...prices) } }];
  }
  if (reply.declined) state.package_declined = true;
  // The final choice at the floor was offered: the next refusal is the customer's decision
  const floorPrice = floorOf(ladderOf(state.dealConfig));
  if ((state.free_lowest_offer === floorPrice || prices.some((p) => samePrice(p, floorPrice))) && /factory warranty/i.test(say) && say.includes("?")) {
    state.floor_decision_asked = true;
  }

  state.current_beat = beat;
  state.delivered_beats = Array.from({ length: beat }, (_, i) => i + 1);
  if (beat >= 1) state.step0_completed = true;
  state.last_spoken_text = say;
  const asked = lastQuestionOf(say);
  if (asked) {
    state.last_question = asked;
    state.last_question_beat = beat;
  }
  state.recent_turns = [...(state.recent_turns ?? []), { customer: customerTranscript, max: say }].slice(-3);
  pushFree(state, customerTranscript, say);

  const ending = reply.endCall;
  if (ending) {
    state.is_stopped = true;
    // The script's "Everything on your paperwork is all set and finalized" is only said when the
    // controller itself verified the details; after a free call every later turn is the plain goodbye
    state.verification_deferred = true;
    if (beat >= LAST_BEAT) onScriptComplete(state);
  }
  const decision: ControllerDecision = {
    textToSpeak: say,
    beatId: beat,
    beatType: ending ? "stop" : "wait",
    toolCalls,
    state,
    intent: "free",
    isScriptComplete: ending,
  };
  decision.metrics = {
    classifierMs: 0,
    usedLLM: true,
    classifierTimedOut: false,
    mode: "free",
    freeReason: outcome.retryReason ? `ok on retry (first try ${outcome.retryReason})` : "ok",
    freeMs: outcome.ms,
    freeAttempts: outcome.attempts,
    controllerMs: Date.now() - t0,
    intent: "free",
    beatBefore,
    beatAfter: beat,
  };
  console.log(`[beat-controller] mode=free (${outcome.ms} ms, attempts ${outcome.attempts}), Beat ${beatBefore} -> ${beat}`);
  return { decision };
}

// -----------------------------------------------------------------------------
// PROMPT-NATIVE ENGINE (MAX_MODE=native, native-engine.ts): no beats. The prompt runs the call; the
// approved content is data; code keeps the disclosure, the ladder, the facts and "a no is never a yes".
// current_beat is only a coarse marker for logs, panels and the lab's scoring:
// 0 before the disclosure, 1 after it, 22 once a price is on the table, 23 accepted, 25 ended after a yes.
// -----------------------------------------------------------------------------
const NATIVE_PRICE_MARK = 22;
const NATIVE_ACCEPTED_MARK = 23;

/** Warms the provider's prompt cache for a native call (portal test start, the call app's warmup) */
export async function primeNativeFor(dealConfig: DealConfig): Promise<boolean> {
  if (engineOf(dealConfig) !== "native") return false;
  const system = withCallContent(contentFor(dealConfig, RECAP_BEATS), () => buildNativeSystemPrompt(nativeData(dealConfig), dealConfig.native_prompt));
  return primeNativePrompt(system);
}

function nativeData(dealConfig: DealConfig) {
  const agent = agentSettings(dealConfig.agent);
  const disclosure = currentContent().builtIn ? FREE_DISCLOSURE : callDisclosure();
  // The approved pitch material: every beat's words except the disclosure and the price/close mechanics
  // (the price, "which two", the confirmation, the paperwork), which the ladder and the prompt cover.
  // Off on the Agent page: the agent works from its context and documents only.
  const talkingPoints = (agent.scriptTalkingPoints ? scriptBeats() : [])
    .filter((b) => b.id > 1 && b.id < PRICE_BEAT)
    .map((b) => formatSpeechText(renderBeatText(b, dealConfig)))
    .filter(Boolean);
  const facts = approvedFacts()
    .map((f) => `- ${f.topic}: ${f.answer}`)
    .join("\n");
  const vehicle = `${dealConfig.vehicle_year} ${dealConfig.vehicle_make} ${dealConfig.vehicle_model}`.trim();
  // What the guard accepts as approved wording: every beat, also the price and close lines left out of
  // the talking points ("everything is covered" is in the approved price line)
  // The customer's screen: this dealership's slides (or today's), part of the same approved version.
  // What they show is approved wording too, so Max's words and the screen come from one source.
  const slides = presentationFor((dealConfig.agent as { screen?: unknown } | undefined)?.screen, dealConfig.vehicle_make);
  const approvedText = `${(agent.scriptTalkingPoints ? scriptBeats() : [])
    .map((b) => formatSpeechText(renderBeatText(b, dealConfig)))
    .join(" ")} ${agentText(agent)} ${slidesText(slides)}`;
  return {
    vehicle,
    talkingPoints,
    facts,
    disclosure,
    ladder: ladderOf(dealConfig),
    approvedText,
    context: agent.context,
    docs: agent.docs,
    priceLadder: agent.priceLadder,
    disclosureOn: agent.disclosure,
    slides,
  };
}

/** A price Max said: the lowest offered so far (the guard allows one step below it, after pushback) */
function recordNativePrice(state: CallState, prices: number[], ladder: readonly number[]): void {
  const lowest = Math.min(...prices, state.free_lowest_offer ?? Infinity);
  state.free_lowest_offer = lowest;
  state.negotiated_price_so_far = lowest;
  state.concession_stage = stageOfPrice(ladder, lowest);
  state.current_beat = Math.max(state.current_beat, NATIVE_PRICE_MARK);
}

const normTranscript = (t: string) => t.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

async function processNativeTurn(
  sessionId: string,
  customerTranscript: string,
  dealConfig: DealConfig,
  onEarly?: (text: string) => void
): Promise<ControllerDecision> {
  const t0 = Date.now();
  const state = getOrCreateCallState(sessionId, dealConfig);
  const beatBefore = state.current_beat;
  const history = freeHistory(state);
  const earlierMax = history.filter((m) => m.role === "assistant").map((m) => m.content);

  const finish = (
    say: string,
    opts: { ending: boolean; toolCalls?: ControllerDecision["toolCalls"]; mode: "native" | "neutral"; reason: string; ms: number; attempts: number }
  ): ControllerDecision => {
    state.last_spoken_text = say;
    const asked = lastQuestionOf(say);
    if (asked) {
      state.last_question = asked;
      state.last_question_beat = state.current_beat;
    }
    state.recent_turns = [...(state.recent_turns ?? []), { customer: customerTranscript, max: say }].slice(-3);
    pushFree(state, customerTranscript, say);
    state.native_replies = (state.native_replies ?? 0) + 1;
    const decision: ControllerDecision = {
      textToSpeak: say,
      beatId: state.current_beat,
      beatType: opts.ending ? "stop" : "wait",
      toolCalls: opts.toolCalls ?? [],
      state,
      intent: "native",
      isScriptComplete: opts.ending,
    };
    decision.metrics = {
      classifierMs: 0,
      usedLLM: opts.mode === "native",
      classifierTimedOut: false,
      mode: opts.mode,
      freeReason: opts.reason,
      freeMs: opts.ms,
      freeAttempts: opts.attempts,
      controllerMs: Date.now() - t0,
      intent: "native",
      beatBefore,
      beatAfter: state.current_beat,
    };
    console.log(JSON.stringify({ event: "native_turn", sessionId, mode: opts.mode, reason: opts.reason, ms: opts.ms, attempts: opts.attempts }));
    return decision;
  };

  // After the call has ended every turn gets the fixed closing line
  if (state.is_stopped) return finish(L.CLOSING_LINE, { ending: true, mode: "neutral", reason: "call ended", ms: 0, attempts: 0 });

  const refused = isPriceRefusal(customerTranscript) || isPlainNo(normTranscript(customerTranscript));
  const pushback = isNativePushback(customerTranscript, state.free_lowest_offer, refused || isPricePushback(customerTranscript));
  if (refused && state.free_disclosure_given) state.native_refusals = (state.native_refusals ?? 0) + 1;

  const data = nativeData(state.dealConfig);
  // The price Max offered last, still waiting for a yes: this turn's words are that yes, or not
  const pendingBefore = data.priceLadder ? (state.native_offer_pending ?? null) : null;
  const unconfirmed = pendingBefore !== null && !saysYesTo(customerTranscript, pendingBefore, refused) ? pendingBefore : null;
  // Disclosure switched off on the Agent page: there is nothing owed
  const disclosureGiven = !data.disclosureOn || Boolean(state.free_disclosure_given);
  if (!data.disclosureOn && !state.step0_completed) {
    state.step0_completed = true;
    state.current_beat = Math.max(state.current_beat, 1);
  }
  const customerSaid = [...history.filter((m) => m.role === "user").map((m) => m.content), customerTranscript].join(" ");
  const outcome = await runNativeTurn(
    {
      system: buildNativeSystemPrompt(data, state.dealConfig.native_prompt),
      history,
      customer: customerTranscript,
      guard: {
        corpus: `${data.approvedText} ${data.facts} ${data.vehicle} ${greetingOf(state.dealConfig)} ${L.CLOSING_LINE}`,
        disclosure: data.disclosure,
        disclosureGiven,
        lowestOffered: state.free_lowest_offer,
        ladder: data.ladder,
        pushback,
        refused,
        customerSaid,
        earlierMax,
        ladderOn: data.priceLadder,
        unconfirmedPrice: unconfirmed,
        customerSaidNow: customerTranscript,
        customerAsksPrice: !pushback && !refused && ASKS_PRICE.test(customerTranscript),
        disclosureOn: data.disclosureOn,
      },
      where: nativeStateNote({
        disclosureGiven,
        lowestOffered: state.free_lowest_offer,
        ladder: data.ladder,
        refusals: state.native_refusals ?? 0,
        priceLadder: data.priceLadder,
        disclosureOn: data.disclosureOn,
      }),
    },
    onEarly
  );

  if (!outcome.ok) {
    // Never the script: the disclosure if it is still owed, else a short neutral line (after any early
    // part already spoken)
    // A price waiting for a yes: any failed reply (a blocked confirmation, a timeout) asks for that yes
    const n = neutralLine({ disclosureGiven, disclosure: data.disclosure, earlierMax, askPrice: unconfirmed, customerNamed: spokenDailyRates(customerTranscript) });
    if (n.isDisclosure) {
      state.free_disclosure_given = true;
      state.step0_completed = true;
      state.current_beat = Math.max(state.current_beat, 1);
    }
    const say = outcome.early ? `${outcome.early} ${n.text}` : n.text;
    const spoken = outcome.early && data.priceLadder ? dailyPricesIn(outcome.early) : [];
    if (spoken.length) recordNativePrice(state, spoken, data.ladder);
    console.log(JSON.stringify({ event: "native_fallback", sessionId, reason: outcome.reason }));
    return finish(say, { ending: false, mode: "neutral", reason: outcome.reason, ms: outcome.ms, attempts: outcome.attempts });
  }

  const { reply, prices } = outcome;
  let say = reply.say;
  // The disclosure: said word for word by the AI, or added by code on its second reply at the latest
  if (!disclosureGiven) {
    if (saysDisclosureVerbatim(say, data.disclosure)) state.free_disclosure_given = true;
    else if ((state.native_replies ?? 0) >= 1 && !reply.endCall) {
      say = `${say} ${disclosureLine(data.disclosure)}`;
      state.free_disclosure_given = true;
    }
    if (state.free_disclosure_given) {
      state.step0_completed = true;
      state.current_beat = Math.max(state.current_beat, 1);
    }
  }

  // The customer's screen: the panels Max's words call for (customer-screen.ts), then the price
  // The AI's own pick (checked: it must fit what's being said) stays on screen; keywords are the backup
  const toolCalls: ControllerDecision["toolCalls"] = turnScreenCalls(customerTranscript, say, reply.show, data.slides);
  const dropped = checkedScreenPicks(reply.show, customerTranscript, say, data.slides).rejected;
  if (reply.show?.length) console.log(JSON.stringify({ event: "screen_pick", sessionId, picked: reply.show, dropped }));
  // A new price waits for a yes; a yes to the waiting price clears it
  if (unconfirmed === null && pendingBefore !== null) state.native_offer_pending = null;
  if (prices.length && data.priceLadder && !reply.endCall) {
    const offered = Math.min(...prices);
    if (pendingBefore === null || Math.abs(offered - pendingBefore) > 0.001 || unconfirmed !== null) state.native_offer_pending = offered;
  }
  if (prices.length && data.priceLadder) {
    recordNativePrice(state, prices, data.ladder);
    toolCalls.push({ name: "show_payment_breakdown", args: { daily_rate: Math.min(...prices) } });
  }
  // Without a price ladder there is no price to have been offered: a clear yes is enough
  const priceOffered = !data.priceLadder || (state.free_lowest_offer !== null && state.free_lowest_offer !== undefined);
  const tag = settleOutcome(reply, { refused, priceOffered, unconfirmed: unconfirmed !== null });
  if (tag === "accepted" && !state.package_declined) {
    if (!state.finalize_confirmed) toolCalls.push({ name: "show_content", args: { item: "deal_summary" } });
    state.finalize_confirmed = true;
    state.current_beat = Math.max(state.current_beat, NATIVE_ACCEPTED_MARK);
  }
  if (tag === "declined" && !state.finalize_confirmed) state.package_declined = true;

  const ending = reply.endCall;
  if (ending) {
    state.is_stopped = true;
    state.verification_deferred = true;
    if (state.finalize_confirmed) state.current_beat = LAST_BEAT;
  }
  state.delivered_beats = Array.from({ length: state.current_beat }, (_, i) => i + 1);
  return finish(say, {
    ending,
    toolCalls,
    mode: "native",
    reason: outcome.retryReason ? `ok on retry (first try ${outcome.retryReason})` : "ok",
    ms: outcome.ms,
    attempts: outcome.attempts,
  });
}

interface ScriptedOptions {
  /** say the approved line word for word (no AI wording) */
  skipSpeech?: boolean;
  /** the words already produced by a combined Option C call, for the approved line `draft` */
  preset?: { draft: string; text: string; speech: "ai" | "script"; speechReason: string; early?: string; ms: number };
  onEarly?: (text: string) => void;
}

async function processScriptedTurn(
  sessionId: string,
  customerTranscript: string,
  dealConfig = DEFAULT_DEAL_CONFIG,
  mockClassification?: ClassificationResult,
  sOpts: ScriptedOptions = {}
): Promise<ControllerDecision> {
  const t0 = Date.now();
  const stateRef = getOrCreateCallState(sessionId, dealConfig);
  const beatBefore = stateRef.current_beat;
  const snapshot = cloneState(stateRef);
  const metrics: TurnMetrics = { classifierMs: 0, usedLLM: false, classifierTimedOut: false };
  let decision = await runControllerTurn(sessionId, customerTranscript, dealConfig, mockClassification, metrics);
  decision = await handleMisses(sessionId, customerTranscript, dealConfig, decision, beatBefore, snapshot, metrics);
  varyRepeat(decision, beatBefore, snapshot.last_spoken_text);
  // AI speech (MAX_SPEECH=ai): the approved line chosen above is the draft; the AI says it in Max's own
  // words, and the checker falls back to the draft on anything it adds or drops (src/lib/ai-speech.ts)
  const recentBefore = decision.state.recent_turns ?? [];
  const preset = sOpts.preset;
  if (preset) {
    // Combined call: its words were for the approved line it was shown; if the line came out different
    // after all, the line is said as it is (after any part already spoken)
    metrics.speechMs = preset.ms;
    if (preset.speech === "ai" && decision.textToSpeak === preset.draft) {
      decision.textToSpeak = preset.text;
      metrics.speech = "ai";
      metrics.speechReason = "ok";
    } else {
      metrics.speech = "script";
      metrics.speechReason = preset.speech === "ai" ? "the approved line changed" : preset.speechReason;
      if (preset.early) decision.textToSpeak = `${preset.early} ${decision.textToSpeak}`;
    }
  } else if (
    !sOpts.skipSpeech &&
    shouldSpeakWithAI({
      intent: decision.intent,
      beatBefore,
      beatAfter: decision.beatId,
      beatType: decision.beatType,
      isScriptComplete: decision.isScriptComplete,
      draft: decision.textToSpeak,
    })
  ) {
    const tSpeech = Date.now();
    const spoken = await speakWithAI(
      {
        customer: customerTranscript,
        draft: decision.textToSpeak,
        intent: decision.intent,
        meaning: metrics.understanding === "ai" ? metrics.aiReason : undefined,
        recentTurns: recentBefore,
      },
      sOpts.onEarly
    );
    metrics.speech = spoken.source;
    metrics.speechReason = spoken.reason;
    metrics.speechMs = Date.now() - tSpeech;
    if (spoken.source === "ai" || spoken.early) decision.textToSpeak = spoken.text;
  }
  decision.state.recent_turns = [...recentBefore, { customer: customerTranscript, max: decision.textToSpeak }].slice(-3);
  if (decision.state.vehicle_disputed) {
    decision.textToSpeak = scrubDisputedVehicle(decision.textToSpeak, decision.state);
    // last_spoken_text is the approved line (the rules look at it), whatever words were spoken
    decision.state.last_spoken_text = scrubDisputedVehicle(decision.state.last_spoken_text, decision.state);
  }
  decision.state.last_said = { script: decision.state.last_spoken_text, said: decision.textToSpeak };
  if (metrics.speech && !isQuietRun()) {
    console.log(`[beat-controller] speech=${metrics.speech} (${metrics.speechReason}, ${metrics.speechMs} ms), Beat ${beatBefore} -> ${decision.beatId}`);
  }
  decision.metrics = {
    ...metrics,
    controllerMs: Date.now() - t0,
    intent: decision.intent,
    beatBefore,
    beatAfter: decision.beatId,
  };
  return decision;
}

// Replies that did not move the call on: Max did not understand, or answered with a canned line
// Short acknowledgements for a reply Max has already given twice this call
const REPEAT_ACKS = ["Understood.", "Got it.", "Okay."];
const firstSentenceOf = (t: string) => (t.match(/^[^.!?]+[.!?]/)?.[0] ?? t).trim();

/**
 * Second automated batch (2026-11-10): the same canned answer every time a customer pushed the same
 * way ("No pressure at all…", the tire and wheel recap, "let's skip straight to your bottom line…"),
 * 3 to 4 times a call. Saying something twice is normal; from the 3rd time on the same beat a reply
 * already given is varied: "As I mentioned, <its first sentence>" plus its question, then a short
 * acknowledgement and the question Max is waiting on. The honest "I don't have that detail" answer
 * (often to different questions) rotates through equivalent wordings instead. Moving to a new beat is
 * never changed.
 */
// Replies that are the script moving on: never varied, whatever was said before
const SCRIPT_ADVANCE_INTENTS = new Set(["agree", "no", "negotiate_price", "move_on", "step0"]);

function varyRepeat(decision: ControllerDecision, beatBefore: number, previousText: string): void {
  const state = decision.state;
  const key = normLine(decision.textToSpeak);
  if (!key) return;
  const counts = (state.said_counts ??= {});
  const before = counts[key] ?? 0;
  counts[key] = before + 1;
  if (before < 2 || decision.isScriptComplete) return;
  // The script moving on to a new beat is never varied; a canned reply is, on any beat (the impatient
  // customer's "bottom line" line came back on different beats)
  if (decision.beatId !== beatBefore && SCRIPT_ADVANCE_INTENTS.has(decision.intent)) return;
  // Short lines ("Is that okay?") only when said three times in a row
  if (key.length < 40 && normLine(previousText) !== key) return;

  let text: string;
  if (decision.textToSpeak.includes(L.UNKNOWN_QUESTION_LINE)) {
    const alt = UNKNOWN_QUESTION_VARIANTS[(before - 2) % UNKNOWN_QUESTION_VARIANTS.length];
    text = decision.textToSpeak.replace(L.UNKNOWN_QUESTION_LINE, alt);
  } else {
    const question = lastQuestionOf(decision.textToSpeak);
    const first = firstSentenceOf(decision.textToSpeak);
    if (before === 2 && first !== question) {
      // "I'll …" / "I'm …" keep their capital I
      const lead = /^I\b/.test(first) ? first : first.charAt(0).toLowerCase() + first.slice(1);
      text = `As I mentioned, ${lead}${question ? ` ${question}` : ""}`;
    } else {
      text = `${REPEAT_ACKS[(before - 2) % REPEAT_ACKS.length]} ${question || pendingQuestion(state)}`;
    }
  }
  decision.textToSpeak = text;
  state.last_spoken_text = text;
}

// Max did not understand the customer: a fragment, his own voice echoed back, or "say that again"
const MISS_INTENTS = new Set(["garbled", "avatar_echo", "repeat_request"]);
// Beats Max must never move past without an answer: consent to recording, the price and the close
const NO_MOVE_ON_BEATS = new Set([1, 22, 23, 24]);
const normLine = (t: string) => t.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const isQuestion = (t: string) => t.trim().endsWith("?") || /^(why|what|how|who|when|where|is|are|do|does|can|could|will|would|should)\b/i.test(t.trim());

/**
 * A reply that did not move the call on because Max did not understand, or that repeats Max's last
 * line word for word. A new question from the customer is never a miss: it gets its own answer,
 * even when that answer is the same "I don't have that detail" line.
 */
function isMiss(decision: ControllerDecision, beatBefore: number, previousText: string, customerTranscript: string): boolean {
  if (decision.beatId !== beatBefore || decision.isScriptComplete || beatBefore < 1 || beatBefore >= 25) return false;
  if (MISS_INTENTS.has(decision.intent)) return true;
  return !isQuestion(customerTranscript) && normLine(decision.textToSpeak) === normLine(previousText);
}

/**
 * Test batch, 2026-11-09: whenever Max did not understand he said the same line again, up to 21
 * times. Misses in a row at the same beat now escalate: the 1st gets the normal reply, the 2nd a
 * shorter rephrase, the 3rd moves on to the next beat. At the recording consent and the price /
 * close (NO_MOVE_ON_BEATS) Max never assumes a yes: he keeps asking a short decision question.
 */
async function handleMisses(
  sessionId: string,
  customerTranscript: string,
  dealConfig: DealConfig,
  decision: ControllerDecision,
  beatBefore: number,
  snapshot: CallState,
  metrics: TurnMetrics
): Promise<ControllerDecision> {
  const state = decision.state;
  if (!isMiss(decision, beatBefore, snapshot.last_spoken_text, customerTranscript)) {
    state.miss_count = 0;
    state.miss_beat = undefined;
    return decision;
  }
  const count = state.miss_beat === beatBefore ? (state.miss_count ?? 0) + 1 : 1;
  state.miss_beat = beatBefore;
  state.miss_count = count;
  if (count < 2) return decision;

  const beat = scriptBeats().find((b) => b.id === beatBefore)!;
  const decisionQuestion =
    beatBefore === 1 ? L.CONSENT_SHORT_LINE : beatBefore === 22 || beatBefore === 23 ? L.PRICE_DECISION_LINE : pendingQuestion(state);

  if (count === 2 || NO_MOVE_ON_BEATS.has(beatBefore)) {
    const text = NO_MOVE_ON_BEATS.has(beatBefore) ? decisionQuestion : `${L.REPHRASE_LINE} ${getBeatCheckInQuestion(beat)}`;
    state.last_spoken_text = text;
    return { ...decision, textToSpeak: text, beatType: "wait", toolCalls: [] };
  }

  // Third miss in a row: move on, as if the customer had said "okay". The state object is restored
  // in place, so callers holding it (processClientTurn) stay in step.
  const restored = cloneState(snapshot);
  for (const k of Object.keys(state)) delete (state as unknown as Record<string, unknown>)[k];
  Object.assign(state, restored, { miss_count: 0, miss_beat: undefined });
  // At a yes/no question ("did you get a chance to test drive it?") moving on must not assume a yes
  // ("Awesome! When you came back from the test drive…"): take the "no" path, without its own opener
  const yesNo = (beat.expects ?? "statement") === "yes_no";
  const next = await runControllerTurn(sessionId, yesNo ? "no" : "okay", dealConfig, { intent: yesNo ? "no" : "agree", topic_beat_ids: [] }, metrics);
  if (yesNo) next.textToSpeak = next.textToSpeak.replace(/^No problem, thanks for letting me know\.\s*/, "");
  next.textToSpeak = `${L.MOVE_ON_LINE} ${next.textToSpeak}`;
  next.state.last_spoken_text = next.textToSpeak;
  next.intent = "move_on";
  return next;
}

async function runControllerTurn(
  sessionId: string,
  customerTranscript: string,
  dealConfig: DealConfig,
  mockClassification: ClassificationResult | undefined,
  metrics: TurnMetrics
): Promise<ControllerDecision> {
  const state = getOrCreateCallState(sessionId, dealConfig);

  // Once stopped (script complete, recording objection, hang-up), stay closed: one fixed line,
  // never the handoff line and never back into the script.
  if (state.is_stopped) {
    const terminalText = state.current_beat >= 25 && !state.verification_deferred ? L.SCRIPT_COMPLETE_LINE : L.CLOSING_LINE;
    return {
      textToSpeak: terminalText,
      beatId: state.current_beat,
      beatType: "stop",
      toolCalls: [],
      state,
      intent: "hang_up",
      isScriptComplete: true,
    };
  }

  // ===========================================================================
  // 3.6 Step 0 (Before Beat 1)
  // ===========================================================================
  if (!state.step0_completed) {
    state.step0_turns++;
    const step0Norm = customerTranscript.toLowerCase().replace(/[^a-z0-9 ]/g, " ").trim();
    // "okay, continue" after a Step 0 pause is not an answer to the check-in: ask it again
    const step0Resuming = state.step0_paused;
    state.step0_paused = false;
    if (step0Resuming && isContinuePhrase(step0Norm)) {
      state.last_spoken_text = L.STEP_0_CHECKIN_LINE;
      return { textToSpeak: L.STEP_0_CHECKIN_LINE, beatId: 0, beatType: "wait", toolCalls: [], state, intent: "step0" };
    }
    // Once the vehicle is disputed, naming another make again ("Are you listening? Audi!") is the same correction
    if (isVehicleCorrection(step0Norm, state.dealConfig) || repeatsVehicleCorrection(step0Norm, state)) {
      const text = vehicleCorrectionReply(state);
      state.last_spoken_text = text;
      return { textToSpeak: text, beatId: 0, beatType: "wait", toolCalls: [], state, intent: "vehicle_discrepancy" };
    }
    const step0Result = await generateStep0Turn(customerTranscript, state.step0_turns, state.dealConfig, {
      introduced: state.max_introduced,
      fillerReasked: state.step0_filler_reasked,
    });
    if (step0Result.reasked) state.step0_filler_reasked = true;
    if (step0Result.text === STEP_0_LISTENING_REPLY) state.step0_paused = true;
    if (/\bI'm Max\b/.test(step0Result.text)) state.max_introduced = true;

    if (step0Result.moveToBeat1) {
      state.step0_completed = true;
      state.current_beat = 1;
      const beat1 = scriptBeats().find((b) => b.id === 1)!;
      const utterance = step0Result.text || getFullBeatUtterance(beat1, state.dealConfig);
      state.last_spoken_text = utterance;
      state.delivered_beats.push(1);

      return {
        textToSpeak: utterance,
        beatId: 1,
        beatType: beat1.type,
        toolCalls: getBeatToolCalls(1, ladderOf(state.dealConfig)),
        state,
        intent: "step0",
      };
    } else {
      state.last_spoken_text = step0Result.text;
      return {
        textToSpeak: step0Result.text,
        beatId: 0,
        beatType: "wait",
        toolCalls: [],
        state,
        intent: "step0",
      };
    }
  }

  // ===========================================================================
  // 3.4 & 3.5 Intent Classification & Matrix Handling
  // ===========================================================================
  const tClassify = Date.now();
  const classification = mockClassification || (await classifyWithLLM(customerTranscript, state));
  metrics.classifierMs = Date.now() - tClassify;
  if (classification.usedLLM) metrics.usedLLM = true;
  if (classification.timedOut) metrics.classifierTimedOut = true;
  if (classification.source) metrics.understanding = classification.source;
  if (classification.aiReason) metrics.aiReason = classification.aiReason;
  // The AI read the whole sentence in context: its yes counts as a yes at a yes/no beat
  const trustedClassification = Boolean(mockClassification) || classification.source === "ai";
  const { topic_beat_ids } = classification;
  let { intent } = classification;
  // Coming back from a pause at this beat ("hold on" ... "okay, continue")
  const resumingFromPause = state.paused_beat === state.current_beat;
  state.paused_beat = undefined;
  if (intent !== "vehicle_discrepancy" && repeatsVehicleCorrection(customerTranscript.toLowerCase().replace(/[^a-z0-9 ]/g, " ").trim(), state)) {
    intent = "vehicle_discrepancy";
  }
  // At the price and the close, any "no" is a "no" to the price: it goes down the approved ladder, then
  // the floor choice, then a decline. Test batch 2026-11-14: "No. I'm not paying for any of it." at
  // $3.25 counted as a generic no, and two of them moved on to Beat 24, "so to confirm, we're moving
  // forward with full vehicle protection" — a sale the customer had just refused.
  if (state.current_beat >= 22 && state.current_beat <= 24 && (intent === "no" || (intent === "agree" && isPriceRefusal(customerTranscript)))) {
    intent = "negotiate_price";
  }
  // What the turn log records; differs from `intent` only where the reply's role is clearer
  let reportedIntent: ControllerDecision["intent"] = intent;

  // understanding=ai means the AI read this reply; rules means the AI-first step was skipped or fell back
  if (!isQuietRun()) {
    console.log(
      `[beat-controller] Turn Intent: "${intent}", Current Beat: ${state.current_beat}, understanding=${metrics.understanding ?? "rules"}` +
        (metrics.aiReason ? ` (${metrics.aiReason})` : "")
    );
  }

  let textToSpeak = "";
  let beatType: "wait" | "continue" | "stop" = "wait";
  let toolCalls: Array<{ name: string; args: Record<string, any> }> = [];

  switch (intent) {
    case "agree": {
      const currentBeatObj = scriptBeats().find((b) => b.id === state.current_beat);
      if (currentBeatObj) {
        const expects = currentBeatObj.expects || (currentBeatObj.check_in ? "statement" : "statement");
        const norm = customerTranscript.toLowerCase().replace(/[^a-z0-9 ]/g, " ").trim();
        // A bare "yeah" right after the clarify line answers "continue, or go over that again?", not the
        // beat's own question (S3: "I guess" -> clarify -> "Yeah" skipped "did you drive it?"). Re-ask it.
        // Likewise "okay, continue" after a pause: resume the beat's question, never treat it as the answer
        const answersClarify = state.last_spoken_text.endsWith(L.CLARIFY_LINE) && isBareAck(norm);
        const resumesAfterPause = resumingFromPause && isContinuePhrase(norm);
        if ((expects === "yes_no" || expects === "open") && (answersClarify || resumesAfterPause)) {
          textToSpeak = pendingQuestion(state);
          beatType = "wait";
          toolCalls = [];
          break;
        }
        // In yes_no beat (Beat 2, 3), a bare "ok" or "sure" without confirmation must NOT advance
        if (expects === "yes_no") {
          const isExplicitDriveOrWalkaround =
            trustedClassification ||
            norm.includes("drove") ||
            norm.includes("drive") ||
            norm.includes("walkaround") ||
            norm.includes("showed") ||
            norm.includes("went over") ||
            norm.includes("did that") ||
            norm === "yes" ||
            norm === "yeah" ||
            norm === "yep" ||
            norm.startsWith("yes ") ||
            norm.startsWith("yeah ") ||
            norm.includes(" yes ") ||
            norm.includes(" yeah ") ||
            norm === "i did" ||
            norm === "we did" ||
            norm === "he did" ||
            norm === "they did" ||
            norm === "sure did";

          if (!isExplicitDriveOrWalkaround) {
            // Uncertain - hold beat and ask confirmation
            if (state.current_beat === 2) {
              textToSpeak = "Just to confirm, did you get a chance to take it for a test drive, or have you not driven it yet?";
            } else {
              textToSpeak = "Just to confirm, did the salesperson do the walkaround with you, or did they not get to that?";
            }
            beatType = "wait";
            break;
          }
        }
      }

      // Beat 25 (expects "open"): only a real name and address finishes the call
      if (currentBeatObj?.expects === "open" && state.current_beat === scriptBeats().length) {
        if (!isVerificationAnswer(customerTranscript)) {
          state.verify_misses = (state.verify_misses || 0) + 1;
          if (state.verify_misses >= 2) {
            // Two non-answers: defer to the paperwork and close, without saying anything was finalized
            state.verification_deferred = true;
            textToSpeak = L.VERIFY_DEFER_LINE;
            beatType = "stop";
            onScriptComplete(state);
          } else {
            textToSpeak = L.VERIFY_REASK_LINE;
            beatType = "wait";
          }
          break;
        }
        state.verify_misses = 0;
        reportedIntent = "provided_details";
      }

      // Beat 23 (expects "open"): "Which two of those do you see the most value in?". A bare yes is
      // not an answer, so re-ask; named coverages are remembered for Beat 24's confirmation.
      if (currentBeatObj?.expects === "open" && state.current_beat === 23 && /which two|most important to you|would you like to keep/i.test(state.last_spoken_text)) {
        const reply = customerTranscript.toLowerCase().replace(/[^a-z0-9 ]/g, " ").trim();
        if (isBareAck(reply)) {
          textToSpeak = "Which two of those do you see the most value in?";
          beatType = "wait";
          break;
        }
        // A removal is not a selection: never confirm it as chosen and never reprice; ask what to keep
        if (EXCLUSION.test(reply)) {
          state.excluded_coverages = namedCoverages(reply);
          textToSpeak = L.KEEP_COVERAGES_REASK_LINE;
          beatType = "wait";
          break;
        }
        state.chosen_coverages = NAMES_ALL_COVERAGES.test(reply) ? COVERAGES.map((c) => c.label) : namedCoverages(reply);
      }

      state.no_count_in_a_row = 0;
      state.ungrounded_count = 0;
      let nextBeatId = state.current_beat + 1;

      // If customer explicitly accepts the offer at Beat 22, jump directly to Beat 24 (confirmation), skipping negotiation (Beat 23)
      if (state.current_beat === 22) {
        const norm = customerTranscript.toLowerCase();
        if (norm.includes("works for me") || norm.includes("that works") || norm.includes("i'll take it") || norm.includes("ill take it") || norm.includes("deal")) {
          nextBeatId = 24;
        }
      }

      // The customer just said yes to a finalize question that named a price (the floor line, or
      // "I can bring that down to ... Does that sound fair?"). Speak Beat 24's confirmation without
      // asking "Are you ready to finalize?" a second time, and carry straight on into Beat 25's
      // verification. Beat 23's own "sound fair?" (about which coverages matter) names no price, so a
      // yes to it is not price acceptance and Beat 24 still asks.
      const lastAsk = state.last_spoken_text;
      const acceptedPricedFinalize =
        /(ready to finalize[^?]*\?|sound fair\?|get you locked in\.)\s*$/i.test(lastAsk) && /dollars/i.test(lastAsk);
      if (state.current_beat === 23 && acceptedPricedFinalize) {
        state.finalize_confirmed = true;
        const beat24 = scriptBeats().find((b) => b.id === 24)!;
        const beat25 = scriptBeats().find((b) => b.id === 25)!;
        state.delivered_beats.push(24, 25);
        state.current_beat = 25;
        const confirmation = formatSpeechText(renderBeatText(beat24, state.dealConfig, state));
        textToSpeak = `${confirmation} ${getFullBeatUtterance(beat25, state.dealConfig, state)}`;
        beatType = beat25.type;
        toolCalls = getBeatToolCalls(24, ladderOf(state.dealConfig));
        break;
      }

      // Check if finished all script beats
      if (nextBeatId > scriptBeats().length) {
        state.is_stopped = true;
        textToSpeak = L.SCRIPT_COMPLETE_LINE;
        beatType = "stop";
        toolCalls = [{ name: "show_content", args: { item: "deal_summary" } }];
        onScriptComplete(state);
        break;
      }

      // If customer is in an impatient flow, skip redundant recaps (Beats 20 & 21) and go directly to Beat 22
      if (state.is_impatient_flow && state.current_beat >= 18 && nextBeatId < 22) {
        nextBeatId = 22;
      }
      state.current_beat = nextBeatId;
      state.delivered_beats.push(nextBeatId);
      const nextBeat = scriptBeats().find((b) => b.id === nextBeatId)!;
      const baseUtterance = getFullBeatUtterance(nextBeat, state.dealConfig, state);
      // Skip the bridge when the beat already opens with a connective ("Now, And the first...")
      const opensWithConnective = /^\W*(and|now|but|that['’]?s|so|also)\b/i.test(baseUtterance);
      const bridge = opensWithConnective ? undefined : BEAT_TRANSITION_BRIDGES[nextBeatId];
      textToSpeak = bridge ? `${bridge} ${baseUtterance}` : baseUtterance;
      beatType = nextBeat.type;
      toolCalls = getBeatToolCalls(nextBeatId, ladderOf(state.dealConfig));
      break;
    }

    case "no": {

      // Beat 2: Did you get a chance to drive the vehicle?
      if (state.current_beat === 2) {
        const norm = customerTranscript.toLowerCase();
        const isNotDriven =
          norm.includes("didn't drive") ||
          norm.includes("did not drive") ||
          norm.includes("didnt drive") ||
          norm.includes("haven't driven") ||
          norm.includes("havent driven") ||
          norm.includes("didn't get a chance") ||
          norm.includes("didnt get a chance") ||
          norm.includes("did not get a chance") ||
          norm.includes("not yet") ||
          norm.includes("never drove") ||
          norm.includes("didn't") ||
          norm.includes("didnt") ||
          norm.includes("haven't") ||
          norm.includes("havent") ||
          (!mockClassification && (norm === "no" || norm === "nope" || norm.startsWith("no ")));

        if (isNotDriven) {
          state.no_count_in_a_row = 0;
          state.current_beat = 4;
          if (!state.delivered_beats.includes(2)) state.delivered_beats.push(2);
          if (!state.delivered_beats.includes(3)) state.delivered_beats.push(3); // Walkaround skipped since not driven
          state.delivered_beats.push(4);
          const beat4 = scriptBeats().find((b) => b.id === 4)!;
          const beat4Utterance = getFullBeatUtterance(beat4, state.dealConfig, state);
          textToSpeak = `No problem, thanks for letting me know. ${beat4Utterance}`;
          beatType = beat4.type;
          toolCalls = getBeatToolCalls(4, ladderOf(state.dealConfig));
          break;
        }
      }

      // Beat 3: Did salesperson do the walkaround?
      if (state.current_beat === 3) {
        state.no_count_in_a_row = 0;
        state.current_beat = 4;
        state.delivered_beats.push(4);
        const beat4 = scriptBeats().find((b) => b.id === 4)!;
        const beat4Utterance = getFullBeatUtterance(beat4, state.dealConfig);
        textToSpeak = `No problem, thanks for letting me know. ${beat4Utterance}`;
        beatType = beat4.type;
        toolCalls = getBeatToolCalls(4, ladderOf(state.dealConfig));
        break;
      }

      // Beat 4: Did salesperson go over the warranty?
      // TXM Branching logic on Q3:
      // If customer says No: "Allow me to go over it really quick to make sure that you understand everything. Also, if you have any questions, please do not hesitate to stop me and ask me."
      // Followed immediately by transitioning to the warranty presentation (Beat 6) and displaying warranty terms.
      if (state.current_beat === 4) {
        state.no_count_in_a_row = 0;
        state.current_beat = 6;
        if (!state.delivered_beats.includes(5)) state.delivered_beats.push(5);
        state.delivered_beats.push(6);
        const beat6 = scriptBeats().find((b) => b.id === 6)!;
        const beat6Utterance = getFullBeatUtterance(beat6, state.dealConfig);
        textToSpeak = `Allow me to go over it really quick to make sure that you understand everything. Also, if you have any questions, please do not hesitate to stop me and ask me. ${beat6Utterance}`;
        beatType = beat6.type;
        toolCalls = getBeatToolCalls(6, ladderOf(state.dealConfig));
        break;
      }

      // Beat 5: "There is actually more information... Is that okay?"
      if (state.current_beat === 5) {
        state.no_count_in_a_row = 0;
        state.current_beat = 6;
        state.delivered_beats.push(6);
        const beat6 = scriptBeats().find((b) => b.id === 6)!;
        const beat6Utterance = getFullBeatUtterance(beat6, state.dealConfig);
        textToSpeak = `I completely understand and I respect your time! By law, before you sign, I'm just required to go over what the manufacturer warranty does and doesn't cover so there are no surprises. Allow me to go over it really quick with you. ${beat6Utterance}`;
        beatType = beat6.type;
        toolCalls = getBeatToolCalls(6, ladderOf(state.dealConfig));
        break;
      }

      state.no_count_in_a_row++;
      if (state.no_count_in_a_row >= 2) {
        // Beat 1 is the recording disclosure: never move on without consent, and (until TXM confirms
        // the two-no rule) never end the call either. Wait for what the customer wants explained.
        // Only an explicit recording objection or a goodbye ends the call.
        if (state.current_beat === 1) {
          textToSpeak = L.TAKE_TIME_LINE;
          beatType = "wait";
          break;
        }
        // After 2 in a row, respect it and move on to the next beat (there is no human handoff)
        state.no_count_in_a_row = 0;
        const nextBeatId = state.current_beat + 1;
        if (nextBeatId > scriptBeats().length) {
          textToSpeak = `${L.REPEATED_NO_LINE} ${L.SCRIPT_COMPLETE_LINE}`;
          beatType = "stop";
          toolCalls = [{ name: "show_content", args: { item: "deal_summary" } }];
          onScriptComplete(state);
          break;
        }
        state.current_beat = nextBeatId;
        state.delivered_beats.push(nextBeatId);
        const nextBeat = scriptBeats().find((b) => b.id === nextBeatId)!;
        textToSpeak = `${L.REPEATED_NO_LINE} ${getFullBeatUtterance(nextBeat, state.dealConfig, state)}`;
        beatType = nextBeat.type;
        toolCalls = getBeatToolCalls(nextBeatId, ladderOf(state.dealConfig));
      } else {
        // Speak lead-in line L.LEAD_IN_NO, then the same beat once more plus its check-in
        const currentBeat = scriptBeats().find((b) => b.id === state.current_beat)!;
        const beatUtterance = getFullBeatUtterance(currentBeat, state.dealConfig);
        textToSpeak = `${L.LEAD_IN_NO} ${beatUtterance}`;
        beatType = currentBeat.type;
      }
      break;
    }

    case "question_in_script": {
      // Speak only the focused sentence(s) from the primary beat in topic_beat_ids.
      // If a beat was already delivered, speak only its concise recap, never repeat the full paragraph or multiple recaps.
      const ids = topic_beat_ids.length > 0 ? topic_beat_ids : [state.current_beat];
      // Pick the first undelivered beat if any, otherwise the primary matched beat
      const undeliveredId = ids.find((id) => !state.delivered_beats.includes(id));
      const targetId = undeliveredId || ids[0];

      let responseText = "";
      if (state.delivered_beats.includes(targetId)) {
        responseText = recapFor(targetId, state.dealConfig) || "As a quick reminder, that coverage is fully included in your protection package.";
      } else {
        const beatObj = scriptBeats().find((b) => b.id === targetId);
        if (beatObj) {
          responseText = formatSpeechText(renderBeatText(beatObj, state.dealConfig));
          state.delivered_beats.push(targetId);
        } else {
          responseText = recapFor(state.current_beat, state.dealConfig) || "As a quick reminder, that coverage is fully included in your package.";
        }
      }

      // Only append check-in if response doesn't already have one and customer is not in impatient flow
      if (!responseText.includes("?") && !state.is_impatient_flow) {
        responseText += ` Does that help clarify things?`;
      }

      textToSpeak = responseText;
      beatType = "wait";
      break;
    }

    case "question_out_of_script": {
      const g = await handleGroundedTurn(customerTranscript, state, scriptBeats().find((b) => b.id === state.current_beat)!, metrics);
      textToSpeak = g.text;
      beatType = g.beatType;
      toolCalls = g.toolCalls;
      break;
    }

    case "price_ask": {
      state.price_defer_count = (state.price_defer_count || 0) + 1;
      const norm = customerTranscript.toLowerCase();
      const isDemandingBottomLine =
        norm.includes("bottom line") ||
        norm.includes("exact cost") ||
        norm.includes("what is this wrap protection going to cost") ||
        norm.includes("tell me the price") ||
        norm.includes("what is the price") ||
        state.price_defer_count > 1;

      // If customer asks for price a second time OR explicitly demands bottom-line price,
      // DO NOT repeat L.DEFER_LINE! Skip educational beats and jump straight to the offer (Beat 22)!
      if (isDemandingBottomLine || state.current_beat >= 21) {
        state.current_beat = 22;
        state.delivered_beats.push(22);
        const beat22 = scriptBeats().find((b) => b.id === 22)!;
        const offerUtterance = getFullBeatUtterance(beat22, state.dealConfig, state);
        textToSpeak = `I hear you loud and clear—let's skip straight to your exact bottom line numbers. ${offerUtterance}`;
        beatType = "wait";
        toolCalls = getBeatToolCalls(22, ladderOf(state.dealConfig));
      } else {
        // First price ask before Beat 22: speak L.DEFER_LINE once, then advance
        const nextBeatId = state.current_beat + 1;
        state.current_beat = nextBeatId;
        state.delivered_beats.push(nextBeatId);
        const nextBeat = scriptBeats().find((b) => b.id === nextBeatId)!;
        const nextUtterance = getFullBeatUtterance(nextBeat, state.dealConfig, state);
        textToSpeak = `${L.DEFER_LINE} ${nextUtterance}`;
        beatType = nextBeat.type;
        toolCalls = getBeatToolCalls(nextBeatId, ladderOf(state.dealConfig));
      }
      break;
    }

    case "negotiate_price": {
      // The dealership's approved ladder (demo: $4 -> $3.50 -> $3.25 -> $3 floor). One step down per
      // push, never below the floor, and a price is only ever one of the ladder's.
      const ladder = ladderOf(state.dealConfig);
      const floor = floorOf(ladder);
      const lastStage = ladder.length;
      const norm = customerTranscript.toLowerCase();
      const namedPrice = parseNamedDailyPrice(customerTranscript, ladder);

      // A lowball under the floor: straight to the floor, once (then through the floor choice below)
      if (namedPrice !== null && namedPrice < floor - 0.005 && (state.concession_stage || 1) < lastStage) {
        state.concession_stage = lastStage;
        state.dealConfig.per_day_price = spokenPrice(floor);
        textToSpeak = floorPriceLine(floor);
        beatType = "wait";
        toolCalls = [{ name: "show_payment_breakdown", args: { daily_rate: floor } }];
        break;
      }

      const currentStage = Math.min(state.concession_stage || 1, lastStage);

      // Customer names a price at or above what Max is currently offering ("how about three
      // fifty" right after Max offered $3.50): accept the current offer, never drop again.
      // Only a lower number or a push ("still too much", "lower") moves down the ladder.
      const currentOffer = priceAtStage(ladder, currentStage);
      const isPushingLower =
        /too much|too high|too expensive|still|lower|cheaper|\bless\b|come down|do better|can t|cant|can't|\bno\b/.test(norm);
      if (namedPrice !== null && namedPrice >= currentOffer - 0.005 && !isPushingLower && !isPriceRefusal(customerTranscript)) {
        state.no_count_in_a_row = 0;
        state.current_beat = 24;
        state.delivered_beats.push(24);
        const beat24 = scriptBeats().find((b) => b.id === 24)!;
        textToSpeak = getFullBeatUtterance(beat24, state.dealConfig, state);
        beatType = beat24.type;
        toolCalls = getBeatToolCalls(24, ladder);
        break;
      }

      if (currentStage < lastStage) {
        // One step down: the first step, a middle step, or the floor
        const nextStage = currentStage + 1;
        const offer = ladder[nextStage - 1];
        state.concession_stage = nextStage;
        state.dealConfig.per_day_price = spokenPrice(offer);
        textToSpeak =
          nextStage === lastStage ? floorConcessionLine(floor) : currentStage === 1 ? firstConcessionLine(ladder[0], offer) : middleConcessionLine(offer);
        beatType = "wait";
        toolCalls = [{ name: "show_payment_breakdown", args: { daily_rate: offer } }];
        state.current_beat = 23;
      } else if (!state.floor_decision_asked) {
        // Pushback after the floor was stated (test batch: the floor line 4 times): let them choose
        state.concession_stage = lastStage;
        state.dealConfig.per_day_price = spokenPrice(floor);
        state.floor_decision_asked = true;
        textToSpeak = floorDecisionLine(floor);
        beatType = "wait";
        toolCalls = [{ name: "show_payment_breakdown", args: { daily_rate: floor } }];
        state.current_beat = 23;
      } else {
        // Still no after the choice: accept it, no package, on to the paperwork
        state.package_declined = true;
        state.current_beat = 25;
        if (!state.delivered_beats.includes(25)) state.delivered_beats.push(25);
        const beat25 = scriptBeats().find((b) => b.id === 25)!;
        textToSpeak = `${L.DECLINE_LINE} ${getFullBeatUtterance(beat25, state.dealConfig, state)}`;
        beatType = beat25.type;
        toolCalls = [{ name: "dismiss_content", args: {} }];
      }
      break;
    }

    case "garbled": {
      // Not understood: say so, then ask the pending question again so the customer knows what to
      // answer (test calls looped "Sorry, I didn't catch that." on its own until they hung up)
      textToSpeak = `${L.GARBLED_LINE} ${pendingQuestion(state)}`;
      beatType = "wait";
      break;
    }

    case "avatar_echo": {
      // Acoustic self-echo from laptop speakers: do NOT speak L.GARBLED_LINE (avoids echo loops).
      // Simply re-prompt the current beat or check-in without advancing state.current_beat.
      const currentBeat = scriptBeats().find((b) => b.id === state.current_beat);
      if (currentBeat) {
        const checkIn = currentBeat.check_in ? formatSpeechText(currentBeat.check_in) : "";
        if (checkIn && checkIn.split(/\s+/).length >= 3) {
          textToSpeak = checkIn;
        } else {
          textToSpeak = getFullBeatUtterance(currentBeat, state.dealConfig, state);
        }
        beatType = "wait";
      } else {
        textToSpeak = L.STEP_0_GREETING;
        beatType = "wait";
      }
      break;
    }

    case "repeat_request": {
      const norm = customerTranscript.toLowerCase();
      const isExplicitRepeat =
        isReExplainRequest(norm.replace(/[^a-z0-9 ]/g, " ")) ||
        norm.includes("repeat") ||
        norm.includes("again") ||
        norm.includes("what did you say") ||
        norm.includes("say that") ||
        norm.includes("say again") ||
        norm.includes("one more time") ||
        norm.includes("pardon") ||
        norm.includes("come again");

      if (state.current_beat === 2 && !isExplicitRepeat) {
        textToSpeak = "Just to confirm, did you get a chance to take it for a test drive, or have you not driven it yet?";
        beatType = "wait";
        break;
      }
      if (state.current_beat === 3 && !isExplicitRepeat) {
        textToSpeak = "Just to confirm, did the salesperson do the walkaround with you, or did they not get to that?";
        beatType = "wait";
        break;
      }
      const currentBeat = scriptBeats().find((b) => b.id === state.current_beat)!;
      textToSpeak = getFullBeatUtterance(currentBeat, state.dealConfig);
      beatType = currentBeat.type;
      break;
    }

    case "restart_request": {
      // Do not reset the pointer; offer to repeat only the last beat
      const currentBeat = scriptBeats().find((b) => b.id === state.current_beat)!;
      textToSpeak = getFullBeatUtterance(currentBeat, state.dealConfig);
      beatType = currentBeat.type;
      break;
    }

    case "human_request": {
      const norm = customerTranscript.toLowerCase();
      // Recording objection at Beat 1: the call cannot proceed without consent, so it ends.
      if (state.current_beat === 1 && (norm.includes("recorded") || norm.includes("recording"))) {
        textToSpeak = "I understand. I'll end this session now.";
        beatType = "stop";
        onScriptComplete(state);
        break;
      }
      // There is no human to hand off to: stay in character, hold the current beat, and let the
      // next turn continue the script normally.
      textToSpeak = L.HANDOFF_LINE;
      beatType = "wait";
      break;
    }

    case "hang_up": {
      state.is_stopped = true;
      textToSpeak = "I understand. I'll end this session now.";
      beatType = "stop";
      onScriptComplete(state);
      break;
    }

    case "pause_request": {
      // Customer asked to pause, hold on, or interjected to speak ("let me tell you", "listen")
      const norm = customerTranscript.toLowerCase();
      const isInterjection =
        norm.includes("let me tell you") ||
        norm.includes("let me speak") ||
        norm.includes("let me finish") ||
        norm.includes("let me complete") ||
        norm.includes("listen") ||
        norm.includes("hear me");
      textToSpeak = isInterjection ? L.LISTENING_LINE : L.PAUSE_LINE;
      state.paused_beat = state.current_beat;
      // At Beat 23 keep the coverage question in front of the customer when they come back
      if (state.current_beat === 23) textToSpeak = `${textToSpeak} ${pendingQuestion(state)}`;
      beatType = "wait";
      toolCalls = [];
      break;
    }

    case "overwhelmed": {
      // Customer asked to slow down. Reassure and re-prompt current check-in without skipping
      const currentBeat = scriptBeats().find((b) => b.id === state.current_beat);
      const checkIn = currentBeat?.check_in ? formatSpeechText(currentBeat.check_in) : "";
      textToSpeak = checkIn ? `${L.SLOW_DOWN_LINE} ${checkIn}` : L.SLOW_DOWN_LINE;
      beatType = "wait";
      toolCalls = [];
      break;
    }

    case "compliment": {
      // Acknowledge vehicle compliments or laughter/humor, then re-ask the current beat's check-in.
      // Never advance (a compliment is not an answer, e.g. to the Beat 1 recording consent) and never end the call.
      const norm = customerTranscript.toLowerCase();
      const isLaughterOrHumor =
        norm.includes("haha") ||
        norm.includes("lol") ||
        (!norm.includes("not funny") && !norm.includes("isnt funny") && !norm.includes("isn t funny") && norm.includes("funny")) ||
        norm.includes("hilarious") ||
        norm.includes("crack me up");

      const leadIn = isLaughterOrHumor ? L.EQ_EXCITEMENT_LINE : L.COMPLIMENT_LINE;
      textToSpeak = `${leadIn} ${pendingQuestion(state)}`;
      beatType = "wait";
      break;
    }

    case "why_asking": {
      // "Why do you keep asking me that": re-ask only the current check-in, not the whole beat
      const currentBeat = scriptBeats().find((b) => b.id === state.current_beat)!;
      textToSpeak = getBeatCheckInQuestion(currentBeat);
      beatType = "wait";
      break;
    }

    case "language_request": {
      textToSpeak = L.LANGUAGE_LINE;
      beatType = "wait";
      break;
    }

    case "number_clarification": {
      // "You mean seven thousand?": answer from the knowledge base, hold the beat, re-ask its check-in.
      // Never re-recite the beat (that would repeat the number being questioned).
      const g = await handleGroundedTurn(customerTranscript, state, scriptBeats().find((b) => b.id === state.current_beat)!, metrics, true);
      textToSpeak = g.text;
      beatType = "wait";
      toolCalls = g.toolCalls;
      break;
    }

    case "classifier_timeout": {
      // The remote classifier was too slow: hold the beat rather than leave dead air or guess
      textToSpeak = L.CLARIFY_LINE;
      beatType = "wait";
      break;
    }

    case "customer_frustrated": {
      // De-escalate frustration, validate time respect, and advance when user requests speed
      state.no_count_in_a_row = (state.no_count_in_a_row || 0) + 1;
      const norm = customerTranscript.toLowerCase();

      // 1. Retail / Dealership markup objection
      if (norm.includes("markup") || norm.includes("ridiculous") || norm.includes("ripoff") || norm.includes("overpriced")) {
        textToSpeak = L.MARKUP_OBJECTION_LINE;
        beatType = "wait";
        toolCalls = [];
        break;
      }

      const wantsProgression =
        norm.includes("get to the point") ||
        norm.includes("point") ||
        norm.includes("move on") ||
        norm.includes("go ahead") ||
        norm.includes("cut to the chase") ||
        norm.includes("make it brief");

      if (wantsProgression && state.current_beat < scriptBeats().length) {
        state.is_impatient_flow = true;
        // If customer demands getting to the point during educational wear & tear (Beats 8-15),
        // skip the weather lecture and jump directly to protection options (Beat 16)!
        if (state.current_beat >= 6 && state.current_beat < 16) {
          state.current_beat = 16;
        } else {
          state.current_beat++;
        }
        state.delivered_beats.push(state.current_beat);
        const nextBeat = scriptBeats().find((b) => b.id === state.current_beat)!;
        const nextUtterance = getFullBeatUtterance(nextBeat, state.dealConfig, state);
        textToSpeak = `Understood, getting straight to it. ${nextUtterance}`;
        beatType = nextBeat.type;
        toolCalls = getBeatToolCalls(state.current_beat, ladderOf(state.dealConfig));
      } else {
        state.is_impatient_flow = true;
        textToSpeak = L.EQ_DEESCALATION_LINE;
        beatType = "wait";
        toolCalls = [];
      }
      break;
    }

    case "customer_anxious": {
      // Reassure anxiety and doubt, zero-pressure psychological safety, re-prompt current beat check-in
      const currentBeat = scriptBeats().find((b) => b.id === state.current_beat);
      const checkIn = currentBeat?.check_in ? formatSpeechText(currentBeat.check_in) : "";
      textToSpeak = checkIn ? `${L.EQ_REASSURANCE_LINE} ${checkIn}` : L.EQ_REASSURANCE_LINE;
      beatType = "wait";
      toolCalls = [];
      break;
    }

    case "identity_question": {
      // Customer asked who Max is. Answer clearly, and re-prompt current beat without advancing!
      const currentBeat = scriptBeats().find((b) => b.id === state.current_beat);
      if (currentBeat) {
        const checkInOrUtterance = currentBeat.check_in
          ? `${L.IDENTITY_LINE} ${formatSpeechText(currentBeat.check_in)}`
          : `${L.IDENTITY_LINE} ${getFullBeatUtterance(currentBeat, state.dealConfig)}`;
        textToSpeak = checkInOrUtterance;
        beatType = currentBeat.type;
        toolCalls = getBeatToolCalls(state.current_beat, ladderOf(state.dealConfig));
      } else {
        textToSpeak = L.IDENTITY_LINE;
        beatType = "wait";
      }
      break;
    }

    case "role_confusion":
    case "confusion": {
      // First time at this beat: the role explanation (at the disclosure, or when asked what Max does)
      // or the beat once more; after that, ask which part instead of repeating it again
      const count = state.confusion_beat === state.current_beat ? (state.confusion_count ?? 0) + 1 : 1;
      state.confusion_beat = state.current_beat;
      state.confusion_count = count;
      const currentBeat = scriptBeats().find((b) => b.id === state.current_beat)!;
      if (count >= 2) textToSpeak = L.WHICH_PART_LINE;
      else if (intent === "role_confusion" || state.current_beat === 1) textToSpeak = `${L.ROLE_EXPLAIN_LINE} ${pendingQuestion(state)}`;
      else textToSpeak = `${L.LEAD_IN_NO} ${getFullBeatUtterance(currentBeat, state.dealConfig)}`;
      beatType = "wait";
      toolCalls = [];
      break;
    }

    case "acknowledge": {
      // AI-first: a story or remark while Max waits on a question. Thank them, ask it again
      textToSpeak = `${L.STEP_0_NEUTRAL_ACK_LINE} ${pendingQuestion(state)}`;
      beatType = "wait";
      toolCalls = [];
      break;
    }

    case "early_price_objection": {
      textToSpeak = `${L.PRICE_LATER_LINE} ${pendingQuestion(state)}`;
      beatType = "wait";
      toolCalls = [];
      break;
    }

    case "pressure_objection": {
      textToSpeak = `${L.NO_PRESSURE_LINE} ${pendingQuestion(state)}`;
      beatType = "wait";
      toolCalls = [];
      break;
    }

    case "sales_question": {
      // Customer asked if this is a sales call. Reassure directly and re-prompt current beat without advancing!
      const currentBeat = scriptBeats().find((b) => b.id === state.current_beat);
      if (currentBeat) {
        const checkInOrUtterance = currentBeat.check_in
          ? `${L.SALES_CALL_LINE} ${formatSpeechText(currentBeat.check_in)}`
          : `${L.SALES_CALL_LINE} ${getFullBeatUtterance(currentBeat, state.dealConfig)}`;
        textToSpeak = checkInOrUtterance;
        beatType = currentBeat.type;
        toolCalls = getBeatToolCalls(state.current_beat, ladderOf(state.dealConfig));
      } else {
        textToSpeak = L.SALES_CALL_LINE;
        beatType = "wait";
      }
      break;
    }

    case "call_purpose": {
      // Customer asked why they are having this call. Answer clearly and re-prompt current beat without advancing!
      const currentBeat = scriptBeats().find((b) => b.id === state.current_beat);
      if (currentBeat) {
        const checkInOrUtterance = currentBeat.check_in
          ? `${L.CALL_PURPOSE_LINE} ${formatSpeechText(currentBeat.check_in)}`
          : `${L.CALL_PURPOSE_LINE} ${getFullBeatUtterance(currentBeat, state.dealConfig)}`;
        textToSpeak = checkInOrUtterance;
        beatType = currentBeat.type;
        toolCalls = getBeatToolCalls(state.current_beat, ladderOf(state.dealConfig));
      } else {
        textToSpeak = L.CALL_PURPOSE_LINE;
        beatType = "wait";
      }
      break;
    }

    case "greeting_check": {
      // Customer checked presence mid-call ("hey", "hello", "are you there").
      // Reassure presence and re-prompt current beat WITHOUT advancing the script!
      const currentBeat = scriptBeats().find((b) => b.id === state.current_beat);
      if (currentBeat) {
        // Answer, then re-ask the question Max is waiting on, so the next "yeah" answers that question
        textToSpeak = `${L.PRESENCE_LINE} ${pendingQuestion(state)}`;
        beatType = "wait";
        toolCalls = getBeatToolCalls(state.current_beat, ladderOf(state.dealConfig));
      } else {
        textToSpeak = "I'm right here with you! Can you hear and see me alright?";
        beatType = "wait";
      }
      break;
    }

    case "ai_question": {
      // Speak L.AI_DISCLOSURE_LINE, hold current beat, re-prompt check-in
      const currentBeat = scriptBeats().find((b) => b.id === state.current_beat);
      if (currentBeat) {
        textToSpeak = `${L.AI_DISCLOSURE_LINE} ${pendingQuestion(state)}`;
        beatType = "wait";
        toolCalls = [];
      } else {
        textToSpeak = `${L.AI_DISCLOSURE_LINE} Can you hear and see me alright?`;
        beatType = "wait";
        toolCalls = [];
      }
      break;
    }

    case "tech_check_ack": {
      // Customer confirmed tech check / video / audio status.
      // Do NOT advance script beats. Re-prompt current beat question politely.
      const currentBeat = scriptBeats().find((b) => b.id === state.current_beat);
      if (currentBeat) {
        const currentUtterance = getFullBeatUtterance(currentBeat, state.dealConfig);
        textToSpeak = `Great! ${currentUtterance}`;
        beatType = currentBeat.type;
      } else {
        textToSpeak = "Great, glad the audio and video are working well!";
        beatType = "wait";
      }
      break;
    }

    case "spouse_objection": {
      const currentBeat = scriptBeats().find((b) => b.id === state.current_beat);
      const checkIn = currentBeat?.check_in ? formatSpeechText(currentBeat.check_in) : "";
      textToSpeak = checkIn ? `${L.SPOUSE_LINE} ${checkIn}` : L.SPOUSE_LINE;
      beatType = "wait";
      break;
    }

    case "insurance_question": {
      const currentBeat = scriptBeats().find((b) => b.id === state.current_beat);
      const checkIn = currentBeat?.check_in ? formatSpeechText(currentBeat.check_in) : "";
      textToSpeak = checkIn ? `${L.INSURANCE_LINE} ${checkIn}` : L.INSURANCE_LINE;
      beatType = "wait";
      break;
    }

    case "cancellation_question": {
      const currentBeat = scriptBeats().find((b) => b.id === state.current_beat);
      const checkIn = currentBeat?.check_in ? formatSpeechText(currentBeat.check_in) : "";
      textToSpeak = checkIn ? `${L.CANCELLATION_LINE} ${checkIn}` : L.CANCELLATION_LINE;
      beatType = "wait";
      break;
    }

    case "vehicle_discrepancy": {
      // Customer says the vehicle on file is wrong: acknowledge once, never argue, re-ask what is
      // pending; from now on every line says "your new vehicle" (vehicle_disputed)
      textToSpeak = vehicleCorrectionReply(state);
      beatType = "wait";
      toolCalls = [];
      break;
    }

    case "manufacturer_vs_dealer": {
      // Customer asked whether warranty/coverage is from manufacturer or dealership, or if they should buy a new warranty
      textToSpeak = L.MANUFACTURER_VS_DEALER_LINE;
      beatType = "wait";
      toolCalls = [];
      break;
    }

    case "other":
    default: {
      const norm = customerTranscript.toLowerCase();
      if (state.current_beat === 22) {
        if (norm.includes("per day") || norm.includes("per month") || norm.includes("day or month")) {
          textToSpeak = unitPriceLine(priceAtStage(ladderOf(state.dealConfig), state.concession_stage));
          beatType = "wait";
          toolCalls = [];
          break;
        }
        if (norm.includes("total") || norm.includes("what is the total") || norm.includes("whats the total") || norm.includes("what s the total")) {
          textToSpeak = totalPriceLine(priceAtStage(ladderOf(state.dealConfig), state.concession_stage));
          beatType = "wait";
          toolCalls = [];
          break;
        }
        if (norm.includes("think") || norm.includes("kids") || norm.includes("children")) {
          textToSpeak = L.THINK_ABOUT_IT_LINE;
          beatType = "wait";
          toolCalls = [];
          break;
        }
        if (norm.includes("drop") || norm.includes("drop the tires") || norm.includes("without tires")) {
          textToSpeak = L.DROP_COVERAGE_LINE;
          beatType = "wait";
          toolCalls = [];
          break;
        }
      }

      if (state.current_beat === 17) {
        if (norm.includes("own tire") || norm.includes("don t need tire") || norm.includes("dont need tire") || norm.includes("without tire")) {
          textToSpeak = L.TIRE_EXCLUSION_LINE;
          beatType = "wait";
          toolCalls = [];
          break;
        }
      }

      if (state.current_beat === 18) {
        if (norm.includes("own oil") || norm.includes("my own") || norm.includes("don t need maintenance") || norm.includes("dont need maintenance")) {
          textToSpeak = L.MAINTENANCE_EXCLUSION_LINE;
          beatType = "wait";
          toolCalls = [];
          break;
        }
      }

      if (state.current_beat === 19 && (norm.includes("not funny") || norm.includes("isnt funny") || norm.includes("isn t funny"))) {
        textToSpeak = L.NOT_FUNNY_LINE;
        beatType = "wait";
        toolCalls = [];
        break;
      }

      const g = await handleGroundedTurn(customerTranscript, state, scriptBeats().find((b) => b.id === state.current_beat)!, metrics);
      textToSpeak = g.text;
      beatType = g.beatType;
      toolCalls = g.toolCalls;
      break;
    }
  }

  state.last_spoken_text = textToSpeak;
  const askedNow = lastQuestionOf(textToSpeak);
  // The clarify line is about the reply, not the beat: the beat's own question stays pending
  if (askedNow && askedNow !== L.CLARIFY_LINE) {
    state.last_question = askedNow;
    state.last_question_beat = state.current_beat;
  }

  return {
    textToSpeak,
    beatId: state.current_beat,
    beatType,
    toolCalls,
    state,
    intent: reportedIntent,
    isScriptComplete: state.is_stopped,
  };
}
