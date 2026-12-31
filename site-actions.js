// Registers what this page can do with the agent runtime. Every action calls the same
// App.page method as the page's own buttons, so the rules live in one place.
import { App } from "./js/app.js";
import { PROFILES } from "./js/profiles.js";
import { DECISIONS } from "./js/review.js";

const none = { type: "object", properties: {}, additionalProperties: false };
const ID = { type: "string", minLength: 1, maxLength: 60, description: "A finding id from website_get_review, such as black-1." };
const DECISION = { type: "string", enum: Object.keys(DECISIONS), description: "must_fix, recommended, or accepted to leave it as is and drop it from the request." };

export const DELIVERY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["destination"],
  properties: {
    destination: { type: "string", enum: Object.keys(PROFILES), description: "online for web players, ebu for EBU R 128 broadcast, atsc for ATSC A/85 broadcast." },
    integratedLufs: { type: "number", minimum: -70, maximum: 5, description: "Measured program loudness in LUFS." },
    truePeakDbtp: { type: "number", minimum: -70, maximum: 12, description: "Measured true peak in dBTP." },
    width: { type: "integer", minimum: 16, maximum: 16384, description: "Picture width in pixels. Give it with height." },
    height: { type: "integer", minimum: 16, maximum: 16384, description: "Picture height in pixels. Give it with width." },
  },
};

const ACTIONS = [
  {
    name: "get_review",
    description: "Read the open film's facts, its destination, every finding with id, timecode, measured value, wanted value, fix and decision, the counts, what is not checked, and the player's position. Call it before answering about the film, and again in each turn that needs it: the visitor can also use the page.",
    effect: "read",
    inputSchema: none,
    execute: () => App.page.getReview(),
  },
  {
    name: "get_sound",
    description: "Read the film's loudness for each second, its silences and where each shot starts. Call it for questions on which part is loud, quiet or silent.",
    effect: "read",
    inputSchema: none,
    execute: () => App.page.getSound(),
  },
  {
    name: "get_shots",
    description: "Read the shot list with timecodes and lengths, the black stretches and the held pictures. Call it for questions on cuts, pacing or a certain shot. It has no description of what a shot shows.",
    effect: "read",
    inputSchema: none,
    execute: () => App.page.getShots(),
  },
  {
    name: "get_captions",
    description: "Read each caption's text and timecodes, and its timing problems. Call it for questions on captions.",
    effect: "read",
    inputSchema: none,
    execute: () => App.page.getCaptions(),
  },
  {
    name: "check_delivery",
    description: "Compare measurements the caller already has, for any film, with a destination's loudness, peak and size. It does not use the film open on this page. Call it when someone gives numbers for another film.",
    effect: "read",
    inputSchema: DELIVERY_SCHEMA,
    execute: (args) => App.page.checkDelivery(args),
  },
  {
    name: "set_destination",
    description: "Change where the open film is headed. The findings are worked out again. Call it only when the visitor names a destination. The visitor can change it back on the page.",
    effect: "write",
    inputSchema: { type: "object", additionalProperties: false, required: ["destination"], properties: { destination: DELIVERY_SCHEMA.properties.destination } },
    execute: (args) => App.page.setDestination(args.destination),
  },
  {
    name: "decide_finding",
    description: "Record the visitor's decision on one finding. Call it only when the visitor says what to do with that finding. The visitor can change it back on the page.",
    effect: "write",
    inputSchema: { type: "object", additionalProperties: false, required: ["id", "decision"], properties: { id: ID, decision: DECISION } },
    execute: (args) => App.page.decide(args.id, args.decision),
  },
  {
    name: "add_note",
    description: "Add something the visitor saw at a time in the film, such as a prop that changes between shots. Use the visitor's own observation, never one of yours. For 'here' or 'now', use playhead from website_get_review. The visitor can remove it on the page.",
    effect: "write",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["seconds", "text", "decision"],
      properties: {
        seconds: { type: "number", minimum: 0, maximum: 86400, description: "Time in seconds from the start of the film." },
        text: { type: "string", minLength: 1, maxLength: 240, description: "What is wrong and what to change, in plain words." },
        decision: DECISION,
      },
    },
    execute: (args) => App.page.addNote(args.seconds, args.text, args.decision),
  },
  {
    name: "jump_to",
    description: "Pause the player on a time in the open film, so the visitor sees that frame. Call it when the visitor asks to see a finding or a moment.",
    effect: "write",
    inputSchema: { type: "object", additionalProperties: false, required: ["seconds"], properties: { seconds: { type: "number", minimum: 0, maximum: 86400, description: "Time in seconds, from a finding or a shot." } } },
    execute: (args) => App.page.jumpTo(args.seconds),
  },
  {
    name: "word_request",
    description: "Change the wording of the revision request on the page. Give an opening line and, for each finding to reword, its id and the new request. The page keeps the list of items, timecodes and measured values itself, and refuses unknown ids. Findings left out keep the wording they have. Returns the full request, and notReworded with the ids that still have the page's own wording.",
    effect: "write",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["opening", "items"],
      properties: {
        opening: { type: "string", maxLength: 400, description: "One or two sentences to the person who will make the changes, about the whole list and not one topic. Empty keeps the current one." },
        items: {
          type: "array",
          maxItems: 60,
          items: { type: "object", additionalProperties: false, required: ["id", "ask"], properties: { id: ID, ask: { type: "string", minLength: 3, maxLength: 300, description: "What to change, as a clear request." } } },
        },
      },
    },
    execute: (args) => App.page.wordRequest(args),
  },
];

export function registerActions(actions) {
  ACTIONS.forEach((action) => actions.register(action));
}
