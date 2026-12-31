// What this site shares with other agent sites. A partner's agent calls it from its own
// page, and it runs here in a hidden frame on this site's origin. It compares numbers the
// partner sends with a public list, and cannot see any film or review.
import { PROFILES, deliveryAnswer } from "../js/profiles.js";

const EVERY_SITE = ["*"];

export function registerActions(actions) {
  actions.register({
    name: "check_delivery",
    description: "Compare a film's measurements with a destination's loudness, peak and size, and get what to change. Send numbers only, never a film. Changes nothing.",
    effect: "read",
    availability: "bridge",
    callerOrigins: EVERY_SITE,
    inputSchema: {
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
    },
    execute: deliveryAnswer,
  });
}
