// The review itself: turns measurements into findings, keeps the reviewer's decisions
// and writes the revision request. No page code here, so the agents, the page and the
// tests all use the same rules.
import { LIMITS, PROFILES, compareDelivery } from "./profiles.js";
import { checkCaptions } from "./captions.js";

export const DECISIONS = {
  must_fix: "Must fix",
  recommended: "Recommended",
  accepted: "Leave as is",
};

const DELIVERY_TITLES = {
  loudness: "Loudness misses the target",
  peak: "Peaks are too high",
  size: "Picture is too small",
  color: "Color tag is wrong",
};

/**
 * Write a time as hours, minutes, seconds and frames.
 *
 * :param time: Seconds.
 * :param fps: Frames per second.
 * :return: A timecode such as 00:00:12:07.
 */
export function timecode(time, fps) {
  const base = Math.max(1, Math.round(fps));
  const total = Math.round(time * fps);
  const parts = [Math.floor(total / (base * 3600)), Math.floor(total / (base * 60)) % 60, Math.floor(total / base) % 60, total % base];
  return parts.map((part) => String(part).padStart(2, "0")).join(":");
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export class Review {
  constructor(film) {
    this.film = film;
    this.profile = "online";
    this.captions = [];
    this.notes = [];
    this.decisions = {};
    this.asks = {};
    this.opening = "";
    this.version = 1;
  }

  changed() {
    this.version += 1;
  }

  findings() {
    const { film } = this;
    const list = [];
    const at = (time) => timecode(time, film.fps);
    const add = (id, desk, decision, time, title, measured, wanted, fix) => list.push({
      id, desk, time, at: time === null ? "Whole film" : at(time), title, measured, wanted, fix,
      decision: this.decisions[id] || decision,
      // Reworded text holds only while the fix it was written for is unchanged.
      ask: this.asks[id]?.fix === fix ? this.asks[id].text : fix,
    });
    const values = {
      integrated: film.sound?.integrated ?? undefined,
      truePeak: film.sound?.truePeak ?? undefined,
      width: film.width,
      height: film.height,
      transfer: film.transfer,
    };
    for (const row of compareDelivery(this.profile, values)) {
      if (row.ok) {
        continue;
      }
      const over = row.key === "loudness" && row.peakAfter !== null && row.peakAfter > PROFILES[this.profile].truePeak;
      const fix = over ? `${row.fix} Peaks would then reach ${row.peakAfter.toFixed(1)} dBTP, so limit them to ${PROFILES[this.profile].truePeak} dBTP.` : row.fix;
      const desk = row.key === "loudness" || row.key === "peak" ? "sound" : "picture";
      add(`delivery-${row.key}`, desk, row.key === "color" ? "recommended" : "must_fix", null, DELIVERY_TITLES[row.key], row.measured, row.wanted, fix);
    }
    if (!film.sound) {
      add("sound-none", "sound", "must_fix", null, "No sound track", "No audio in the file", "A sound track", "Export again with sound, or confirm that the film is meant to be silent.");
    }
    film.picture.blacks.filter((black) => !black.edge).forEach((black, index) => {
      const flash = black.frames <= 6;
      add(`black-${index + 1}`, "picture", flash ? "must_fix" : "recommended", black.start,
        flash ? "Black flash between shots" : "Black stretch in the film",
        `${plural(black.frames, "black frame")}`, flash ? "No gap at the cut" : "Black only where you planned it",
        flash ? "Close the gap in the timeline so the shots meet." : "Check that this black is planned. If not, close it.");
    });
    film.picture.holds.forEach((hold, index) => {
      add(`hold-${index + 1}`, "picture", "recommended", hold.start, "Picture stands still",
        `${plural(hold.frames, "identical frame")}, ${(hold.end - hold.start).toFixed(1)} s`, "Movement, unless the hold is planned",
        "Replace the held frames with moving footage, or confirm the freeze is planned.");
    });
    (film.sound?.silences || []).filter((gap) => gap.start > 0.3 && gap.end < film.seconds - 0.3).forEach((gap, index) => {
      add(`silence-${index + 1}`, "sound", "recommended", gap.start, "Sound drops out",
        `${(gap.end - gap.start).toFixed(1)} s of silence`, "Room tone or music under every shot",
        "Fill the gap with room tone, or confirm the silence is planned.");
    });
    const problems = checkCaptions(this.captions, {
      cuts: film.picture.cuts.map((cut) => cut.time), fps: film.fps, seconds: film.seconds, limits: LIMITS,
    });
    for (const problem of problems) {
      const { number } = problem.caption;
      const id = `caption-${number}-${problem.kind}`;
      if (problem.kind === "early") {
        add(id, "captions", "must_fix", problem.time, `Caption ${number} appears before its shot`,
          `${plural(problem.frames, "frame")} early`, `In on the cut at ${at(problem.cut)}`, `Start caption ${number} at ${at(problem.cut)}.`);
      } else if (problem.kind === "hangs") {
        add(id, "captions", "recommended", problem.time, `Caption ${number} hangs over the cut`,
          `${plural(problem.frames, "frame")} late`, `Out on the cut at ${at(problem.cut)}`, `End caption ${number} at ${at(problem.cut)}.`);
      } else if (problem.kind === "fast") {
        add(id, "captions", "recommended", problem.time, `Caption ${number} is too fast to read`,
          `${problem.speed.toFixed(0)} characters a second`, `${problem.limit} or fewer`, `Shorten caption ${number} or keep it on screen longer.`);
      } else if (problem.kind === "overlap") {
        add(id, "captions", "must_fix", problem.time, `Captions ${number} and ${problem.next} overlap`,
          "Two captions at once", "One at a time", `End caption ${number} before caption ${problem.next} starts.`);
      } else {
        add(id, "captions", "must_fix", problem.time, `Caption ${number} runs past the end`,
          `Ends at ${at(problem.time)}`, `Film ends at ${at(film.seconds)}`, `End caption ${number} inside the film.`);
      }
    }
    for (const note of this.notes) {
      add(note.id, "reviewer", note.decision, note.time, note.text, "Seen by the reviewer", "", note.text);
    }
    const order = { must_fix: 0, recommended: 1, accepted: 2 };
    return list.sort((a, b) => order[a.decision] - order[b.decision] || (a.time ?? -1) - (b.time ?? -1));
  }

  refuse(reason, field) {
    return { ok: false, reason, field };
  }

  setProfile(key) {
    if (!PROFILES[key]) {
      return this.refuse("There is no such destination.", "profile");
    }
    this.profile = key;
    this.changed();
    return { ok: true, version: this.version };
  }

  decide(id, decision) {
    if (!this.findings().some((finding) => finding.id === id)) {
      return this.refuse("There is no finding with that id. Read the review again.", "id");
    }
    if (!DECISIONS[decision]) {
      return this.refuse("Choose must_fix, recommended or accepted.", "decision");
    }
    this.decisions[id] = decision;
    this.changed();
    return { ok: true, version: this.version };
  }

  addNote(time, text, decision = "recommended") {
    const words = String(text || "").trim();
    if (!words) {
      return this.refuse("Write what you saw.", "text");
    }
    if (words.length > 240) {
      return this.refuse("Keep the note to 240 characters.", "text");
    }
    if (!(time >= 0 && time <= this.film.seconds)) {
      return this.refuse(`Choose a time inside the film, 0 to ${this.film.seconds.toFixed(1)} seconds.`, "seconds");
    }
    const id = `note-${this.notes.reduce((top, note) => Math.max(top, Number(note.id.slice(5))), 0) + 1}`;
    this.notes.push({ id, time, text: words, decision });
    this.changed();
    return { ok: true, id, version: this.version };
  }

  removeNote(id) {
    this.notes = this.notes.filter((note) => note.id !== id);
    delete this.decisions[id];
    this.changed();
  }

  setCaptions(captions) {
    this.captions = captions;
    this.changed();
  }

  // The agent may change the words of a request, never its numbers or its list of items.
  wordRequest({ opening = "", items = [] }) {
    const open = new Map(this.findings().filter((finding) => finding.decision !== "accepted").map((finding) => [finding.id, finding]));
    for (const item of items) {
      if (!open.has(item.id)) {
        return this.refuse(`${item.id} is not in this request. Use the ids of findings marked must_fix or recommended.`, "items");
      }
    }
    this.opening = opening.trim() || this.opening;
    Object.assign(this.asks, Object.fromEntries(items.map((item) => [item.id, { text: item.ask.trim(), fix: open.get(item.id).fix }])));
    this.changed();
    const notReworded = [...open.values()].filter((finding) => finding.desk !== "reviewer" && this.asks[finding.id]?.fix !== finding.fix).map((finding) => finding.id);
    return { ok: true, version: this.version, notReworded, request: this.requestText() };
  }

  requestText() {
    const list = this.findings();
    const lines = [`# Revision request: ${this.film.name}`, "", `Destination: ${PROFILES[this.profile].name}`,
      `Checked: ${this.film.width} × ${this.film.height}, ${Number(this.film.fps.toFixed(3))} fps, ${timecode(this.film.seconds, this.film.fps)}`, ""];
    if (this.opening) {
      lines.push(this.opening, "");
    }
    for (const key of ["must_fix", "recommended"]) {
      const group = list.filter((finding) => finding.decision === key);
      if (!group.length) {
        continue;
      }
      lines.push(`## ${DECISIONS[key]} (${group.length})`, "");
      group.forEach((finding, index) => {
        lines.push(`${index + 1}. **${finding.at}** ${finding.ask}`);
        if (finding.desk !== "reviewer") {
          lines.push(`   Measured: ${finding.measured}. Wanted: ${finding.wanted}.`);
        }
      });
      lines.push("");
    }
    if (!list.some((finding) => finding.decision !== "accepted")) {
      lines.push("Nothing to change. This film is cleared for delivery.", "");
    }
    return lines.join("\n");
  }

  state() {
    const { film } = this;
    return {
      film: { name: film.name, isSample: Boolean(film.isSample), seconds: Number(film.seconds.toFixed(2)), length: timecode(film.seconds, film.fps), fps: Number(film.fps.toFixed(3)), width: film.width, height: film.height, codec: film.codec },
      destination: { key: this.profile, ...PROFILES[this.profile] },
      destinations: Object.entries(PROFILES).map(([key, profile]) => ({ key, name: profile.name })),
      captionsLoaded: this.captions.length,
      findings: this.findings().map(({ id, desk, at, time, title, measured, wanted, fix, decision }) => ({ id, desk, at, seconds: time, title, measured, wanted, fix, decision })),
      counts: this.findings().reduce((sum, finding) => ({ ...sum, [finding.decision]: (sum[finding.decision] || 0) + 1 }), {}),
      notChecked: ["story", "continuity of props, clothes and cars", "spelling inside the picture", "rights to music and images"],
      version: this.version,
    };
  }
}
