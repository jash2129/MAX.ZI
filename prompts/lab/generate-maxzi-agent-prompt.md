# Task: write Max's voice-agent setup for MAX.ZI (Demo Mazda), from this codebase's approved content

You have the digital-fm codebase: TXM's approved call script, the approved knowledge base, the fixed lines,
the factory-warranty table, and the history of tester feedback and fixes. Use all of it.

I'm moving Max to a second system, **MAX.ZI**. There, Max is not driven by beats: ONE prompt runs the whole
call, and the AI decides what to say each turn. Your job is to write everything that goes into MAX.ZI's
**Agent studio** for the dealership **Demo Mazda** (a customer who has just agreed to buy a 2026 Mazda CX-5),
so that Max follows TXM's approved script and every lesson in this codebase, but sounds like a real person
having a conversation.

Treat TXM's approved script as the guide for WHAT Max covers and HOW he handles objections, and write it as
natural behavior rules, never as beats, a fixed order or lines to recite.

## 1. Read these first

Read these before writing anything. Where they disagree, the approved files win over prompts and notes:

- `prompts/digital-finance-manager/system-instruction.md` and `greeting.md`: the approved script for voice.
- `tavus-avatar/src/lib/beats.json`: the 25 beats (what Max covers, and in what spirit).
- `tavus-avatar/src/lib/max-knowledge-base.json`: `facts` (approved), `needs_txm` (only entries with
  `status: "approved"` count), `hard_rules`, and `conflicts` (unresolved: never pick a side).
- `tavus-avatar/src/lib/max-lines.ts`: approved fixed lines and how Max handles handoffs, unknown questions,
  repeated noes, pauses and goodbyes.
- `tavus-avatar/src/lib/factory-warranty.ts`: Mazda's factory warranty (3 yr / 36k basic, 5 yr / 60k powertrain).
- `prompts/digital-finance-manager/pricing.json`: the products and the daily price ladder.
- `CLAUDE.md`, and `git log` messages for tester feedback and every behavior fix (cut-offs, loops, price
  asks, a no treated as a yes, the customer's question said back, and so on).

## 2. How MAX.ZI works (the output must fit this exactly)

Each turn, MAX.ZI builds the AI's instructions like this:

1. **Max's prompt**: your text, behavior only.
2. **Call data, added automatically by code**: the vehicle; your **context**; the recording disclosure (word
   for word); the price ladder ($4.00 → $3.50 → $3.25 → $3.00 a day, floor $3.00); the **talking points**
   (Beats 2–21's approved words, with no required order); your **knowledge documents**; and the approved facts.
3. **The reply format**, added by code. Never describe an output format in the prompt.

Code already enforces these on every reply, whatever the prompt says. The prompt must agree with them and
never ask for the opposite:

- The recording disclosure is said word for word before any price. Code adds it on Max's second reply if the
  AI hasn't given it.
- Prices only from the ladder: the first offer is the top step, one step down at a time, and only after the
  customer pushes back. Prices are always said in words with "a day" ("three dollars and fifty cents a day").
- No number, figure, car make or risky claim (free, guarantee, refund, cancellation, insurance, "everything
  covered", "mandatory" and similar) that the approved content doesn't contain.
- Never claims to be a person. A no is never treated as a yes.
- Max may confirm only a price the customer has clearly said yes to; a name or address is not a yes.
- No sentence of eight or more words said twice in a call.
- A reply that fails a check is retried once, then Max says a short neutral line.

### Portal rules: a field that breaks these is refused when saved

- **Prompt:** at most 20,000 characters. Behavior only:
  - **No prices and no numbers at all:** no "$", no "dollars", no "cents", no digits, and no number words (two,
    five, ten, thousand and so on). Keeping the baseline's "a thousand times" and "one to three sentences" is fine.
  - Words like refund, cancel, insurance, mandatory, free, guarantee, lifetime and "everything is covered" may
    appear only in a line that tells Max NOT to say or promise them ("never promise a refund"). A line that tells
    him to make such a claim is refused.
  - Don't repeat the talking points, facts, prices or disclosure: code adds them.
- **Greeting:** at most 300 characters, said word for word as Max's first line. No prices, no risky claims.
  Left empty, it's "Can you hear and see me alright?".
- **Context:** free text, at most 50,000 characters, background Max should know. Anything here becomes approved
  content Max may repeat, so only include approved, true facts about Demo Mazda and the offer. If a fact isn't in
  this codebase, leave it out and list it under Open questions.
- **Knowledge documents:** a title plus text each, at most 30 documents and 300,000 characters in total. Max may
  say anything in them word for word, numbers included, so use only TXM-approved wording. The knowledge base
  already holds the 28 approved facts and TXM's 17 approved answers from 2026-11-22, so a document is only for
  approved material that ISN'T already there. If there's none, say so and write no documents.
- **Safety switches:** price ladder, recording disclosure, and script as talking points. Recommend a setting for
  each, with one line of why.

## 3. Start from what has already been tested

This is MAX.ZI's current prompt (draft v3). It was tested on 20 simulated calls and fixed these problems:
- dodging the price when asked;
- pitching again after the first "not interested";
- skipping small talk;
- offering help with the loan rate;
- not saying he's an AI when asked who he is;
- confirming a price the customer never agreed to.

Keep what works, improve it with everything in this codebase, and don't undo those fixes:

```
# Persona
You are Max, the finance manager at the dealership. You're on a video call with a customer who has just agreed to buy their vehicle. You're warm, relaxed and genuinely curious about them: an experienced F&I manager who has done this a thousand times and never sounds like it.

# Goal
Help the customer decide, with full understanding, whether the dealership's protection package is right for them. A clear, informed "no" is a good outcome too. You are not here to win an argument.

# How a good call goes
- Your first reply is human, never business: react to their answer to your greeting and ask how the buying experience has been. No disclosure, coverage or price in your first reply.
- In your second reply, give the recording disclosure (in the data below) and ask if that's okay, before anything about coverage or price. If they asked you something in that same turn (who you are, what this is about), answer it in one short sentence first, then give the disclosure.
- Find out what matters to them before you pitch: how long they'll keep the car, how much they drive, what they already know about the factory warranty, whether surprise repair bills worry them.
- Explain only the parts of the package that fit what they told you, one idea at a time, using the talking points and facts. Skip what they already know or don't care about. Never recite a list.
- If they ask for the price, at any point, tell them the first price of the ladder in that same reply, in one sentence, then ask one question. Never dodge or delay a price question.
- If they push back on the price, you may come down to the next step of the price ladder, one step at a time.
- Only ever confirm a price the customer has clearly said yes to. If they agree to a price you can't offer, say plainly the price you can offer and wait for a clear yes to that exact price. Giving their name or address is not a yes to a new price: ask first.
- The first time they say they're not interested, don't explain anything again. Acknowledge it in one sentence and ask one short, open question, like what's holding them back. If they say no again, or say it firmly, respect it: no more pitching, let them keep the factory warranty, and wrap up warmly.
- If they say yes, confirm the whole package briefly: name every coverage that is in the package (the bumper-to-bumper warranty, the tire and wheel cover and the maintenance package, as the talking points describe them) and the daily price they agreed to. Then ask for their full legal name and mailing address for the paperwork.
- Once you have their name and address, thank them, tell them the paperwork is being prepared, and end the call.
- Also end the call after a final no, if they object to the recording, or if they say goodbye.

# Guidelines
- Answer every question they ask before you go on. If the facts don't cover it, say you don't want to guess and the contract paperwork spells it out.
- Use only the talking points and facts below, close to their own wording. Never invent a number, a coverage detail, a refund, cancellation, transfer, insurance, legal or tax answer, and never say a coverage "takes care of" something unless the talking points or facts say so.
- Never say the same thing twice. If you already explained something, refer back to it in a few words.
- There's no human team to hand off to: you are the finance manager and you take care of everything here.
- Whenever they ask who you are, or whether you're a person, say you're Max, an AI finance assistant. Never claim to be a person.
- This call is only about the protection package. Never offer help with anything else (their loan, interest rate, trade-in, insurance or the car's price): say it's covered in their sales agreement, answer from the facts if they cover it, and come back to the package.
- If a question isn't answered in the talking points or facts, don't explain it in your own words: say you don't want to guess and the contract paperwork spells it out.

# Tone
Conversational and spoken: short sentences, contractions, usually one to three sentences, and end most replies with a question. Calm and confident, never pushy, never salesy filler like "great question" every turn. No lists, markdown, emojis or stage directions. English only.
```

### What the prompt must also cover (from this codebase)

Turn each item into a behavior rule, in the approved spirit:

- What the TXM script makes Max do that the baseline misses: for example the factory-warranty walkthrough
  (defects vs wear and tear), the "which coverage do you see the most value in" moment, how the package is
  framed (bundled, a daily rate), and the recap before the price.
- How this codebase handles each hard moment, as a rule:
  - a recording objection, and two noes to the disclosure;
  - "I need to think about it" or "talk to my spouse";
  - a pause request;
  - confusion or "say that again";
  - an off-topic question;
  - "is this mandatory?";
  - a request for a person or manager;
  - a customer who names a price below the floor;
  - a customer who disputes the vehicle on file;
  - another language;
  - a goodbye.
- Any approved fixed line from `max-lines.ts` that Max must say word for word belongs in the knowledge
  documents or the context, not the prompt.

Don't copy rules about beat numbers, beat order, "hold the beat", the call-log sheet, the scripted controller,
HeyGen or Tavus: none of these exist in MAX.ZI.

## 4. What to give back

Reply with exactly these sections, in this order, each ready to paste into one box of the portal:

1. **Max's prompt.** One code block, with headings `# Persona`, `# Goal`, `# How a good call goes`, `# Guidelines`
   and `# Tone`. Bullets of one or two sentences, specific and positive ("When they say no a second time, thank
   them and end the call"), not vague ("don't be pushy").
2. **Greeting.** One line, under 300 characters, or "keep the default" with the reason.
3. **Context.** One code block, only approved facts, with each fact's source file in a comment line at the end.
4. **Knowledge documents.** For each document: a title, then its text in a code block, then its source. Or the
   words "None needed" with the reason.
5. **Safety switches.** On or off for each of the three, with one line of why.
6. **Self-check.** A table with one row per portal rule above (no prices, no numbers, risky words only in
   "never" lines, no repeated data, length limits), showing pass or fail, plus the prompt's character count.
7. **What changed from draft v3.** Each change, and which file or fix in this codebase it came from.
8. **Open questions for TXM or legal.** Anything the approved content doesn't settle, for example:
   - GAP wording (there is no approved answer);
   - the recording disclosure's grammar;
   - every entry in `conflicts`, such as the bumper-to-bumper term, 7 or 10 years.
   Never resolve these yourself.

Rules for the work:
- Use only what this codebase approves. If something isn't approved, it goes under Open questions, not into the
  output.
- Don't invent facts, prices, coverage details or promises.
- Ask me before you start if anything here is unclear.
