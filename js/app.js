// The page. Every button and every agent action goes through the one App.page object.
import { measureFilm } from "./capture.js";
import { checkCaptions, readCaptions } from "./captions.js";
import { LIMITS, PROFILES, compareDelivery, deliveryAnswer } from "./profiles.js";
import { DECISIONS, Review, timecode } from "./review.js";

const $ = (selector) => document.querySelector(selector);
const SVG = "http://www.w3.org/2000/svg";
const RING = "M10 60C4 20 30 6 56 9c26 3 38 24 35 52-3 26-22 38-46 35C22 94 6 78 13 46c4-17 14-29 28-35";

function el(tag, text = "", props = {}) {
  const node = document.createElement(tag);
  node.textContent = text;
  return Object.assign(node, props);
}

function svg(tag, attributes) {
  const node = document.createElementNS(SVG, tag);
  Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, value));
  return node;
}

class Page {
  constructor() {
    this.review = null;
    this.busy = false;
    this.url = null;
  }

  // ---- what the agents and the page both call ----

  needFilm() {
    return this.review ? null : { ok: false, reason: this.busy ? "The film is still being checked. Try again in a moment." : "No film is open. Ask the visitor to open one with the Open a film button.", field: "film" };
  }

  getReview() {
    return this.needFilm() || { ok: true, ...this.review.state(), playhead: Number($("#player").currentTime?.toFixed(2) || 0) };
  }

  getSound() {
    const refusal = this.needFilm();
    if (refusal) {
      return refusal;
    }
    const { film } = this.review;
    if (!film.sound) {
      return { ok: true, sound: null, note: "The file has no sound track." };
    }
    const step = Math.max(1, Math.ceil(film.sound.curve.length / 240));
    const curve = film.sound.curve.filter((_, index) => index % step === 0).map((value, index) => ({ second: index * step, lufs: Number(value.toFixed(1)) }));
    return {
      ok: true,
      integratedLufs: Number(film.sound.integrated?.toFixed(1)),
      truePeakDbtp: Number(film.sound.truePeak?.toFixed(1)),
      shortTermBySecond: curve,
      silences: film.sound.silences.slice(0, 60),
      shotStarts: film.picture.shots.slice(0, 200).map((shot) => Number(shot.start.toFixed(2))),
    };
  }

  getShots() {
    const refusal = this.needFilm();
    if (refusal) {
      return refusal;
    }
    const { film } = this.review;
    const at = (time) => timecode(time, film.fps);
    const span = (item) => ({ start: at(item.start), end: at(item.end), startSeconds: Number(item.start.toFixed(2)), frames: item.frames, seconds: Number((item.end - item.start).toFixed(2)) });
    return {
      ok: true,
      shotCount: film.picture.shots.length,
      shots: film.picture.shots.slice(0, 300).map((shot) => ({ number: shot.number, ...span(shot) })),
      blackStretches: film.picture.blacks.slice(0, 60).map((black) => ({ ...span(black), atStartOrEndOfFilm: black.edge })),
      heldPictures: film.picture.holds.slice(0, 60).map(span),
      note: "Cuts are found from the change between frames. A dissolve is not counted as a cut.",
    };
  }

  getCaptions() {
    const refusal = this.needFilm();
    if (refusal) {
      return refusal;
    }
    const { film, captions } = this.review;
    const problems = checkCaptions(captions, { cuts: film.picture.cuts.map((cut) => cut.time), fps: film.fps, seconds: film.seconds, limits: LIMITS });
    return {
      ok: true,
      loaded: captions.length,
      readingLimit: LIMITS,
      captions: captions.slice(0, 250).map((caption) => ({
        number: caption.number, start: timecode(caption.start, film.fps), end: timecode(caption.end, film.fps), text: caption.text.slice(0, 200),
        problems: problems.filter((problem) => problem.caption === caption).map((problem) => problem.kind),
      })),
    };
  }

  change(result) {
    if (result.ok) {
      this.render();
    }
    return result;
  }

  setDestination(key) {
    return this.needFilm() || this.change(this.review.setProfile(key));
  }

  decide(id, decision) {
    return this.needFilm() || this.change(this.review.decide(id, decision));
  }

  addNote(seconds, text, decision) {
    return this.needFilm() || this.change(this.review.addNote(seconds, text, decision));
  }

  wordRequest(input) {
    return this.needFilm() || this.change(this.review.wordRequest(input));
  }

  jumpTo(seconds) {
    const refusal = this.needFilm();
    if (refusal) {
      return refusal;
    }
    if (!(seconds >= 0 && seconds <= this.review.film.seconds)) {
      return { ok: false, reason: `Choose a time from 0 to ${this.review.film.seconds.toFixed(1)} seconds.`, field: "seconds" };
    }
    const player = $("#player");
    player.pause();
    // Half a frame in, so the player shows this frame and not the one before it.
    player.currentTime = Math.min(this.review.film.seconds - 0.01, seconds + 0.5 / this.review.film.fps);
    return { ok: true, at: timecode(seconds, this.review.film.fps) };
  }

  checkDelivery(input) {
    return deliveryAnswer(input);
  }

  // ---- loading ----

  say(text, bad = false) {
    $("#message").textContent = text;
    $("#message").classList.toggle("bad", bad);
  }

  async openFilm(blob, name, { isSample = false, captions = "" } = {}) {
    if (this.busy) {
      this.say("One film is still being checked. Wait for it to finish.");
      return;
    }
    this.busy = true;
    const bar = $("#progress");
    bar.hidden = false;
    try {
      const film = await measureFilm(blob, name, (stage, share) => {
        this.say(`${stage}…`);
        bar.value = share;
      });
      film.isSample = isSample;
      const destination = this.review?.profile;
      this.review = new Review(film);
      if (destination) {
        this.review.profile = destination;
      }
      if (captions) {
        this.review.captions = readCaptions(captions);
      }
      if (this.url) {
        URL.revokeObjectURL(this.url);
      }
      this.url = URL.createObjectURL(blob);
      $("#player").src = this.url;
      this.say(isSample
        ? "This is the sample: an invented advert with six planted faults. Open your own film to check it."
        : `Checked ${film.frameCount.toLocaleString("en")} frames of ${name}. ${this.review.captions.length ? "" : "Add captions to check their timing too."}`);
      this.render();
    } catch (error) {
      this.say(error.message, true);
    } finally {
      this.busy = false;
      bar.hidden = true;
    }
  }

  async openSample() {
    try {
      const [film, captions] = await Promise.all(["media/sample.mp4", "media/sample.srt"].map((path) => fetch(new URL(`../${path}`, import.meta.url))));
      if (!film.ok || !captions.ok) {
        throw new Error("missing");
      }
      await this.openFilm(await film.blob(), "Halden Kettle, 18 seconds", { isSample: true, captions: await captions.text() });
    } catch {
      $("#progress").hidden = true;
      this.say("The sample film did not load. You can still open your own film.");
    }
  }

  async openCaptions(file) {
    const refusal = this.needFilm();
    if (refusal) {
      this.say("Open the film first, then add its captions.", true);
      return;
    }
    const captions = readCaptions(await file.text());
    if (!captions.length) {
      this.say("No captions found in that file. Use an SRT or WebVTT file.", true);
      return;
    }
    this.review.setCaptions(captions);
    this.say(`Checked ${captions.length} captions from ${file.name}.`);
    this.render();
  }

  // ---- drawing ----

  render() {
    const findings = this.review.findings();
    this.drawSheet();
    this.drawStrip(findings);
    this.drawFindings(findings);
    this.drawRequest(findings);
    $("#destination").value = this.review.profile;
    $("#film-name").textContent = this.review.film.name;
  }

  drawSheet() {
    const { film, profile } = this.review;
    const rows = compareDelivery(profile, { integrated: film.sound?.integrated ?? undefined, truePeak: film.sound?.truePeak ?? undefined, width: film.width, height: film.height, transfer: film.transfer });
    const names = { loudness: "Loudness", peak: "True peak", size: "Picture size", color: "Color tag" };
    const body = $("#film-sheet tbody");
    body.replaceChildren();
    const add = (name, measured, wanted, ok) => {
      const row = el("tr");
      row.append(el("th", name, { scope: "row" }), el("td", measured), el("td", wanted), el("td", ok === null ? "" : ok ? "Pass" : "Fix", { className: `result ${ok ? "pass" : "miss"}` }));
      body.append(row);
    };
    rows.forEach((row) => add(names[row.key], row.measured.replace("Transfer tag: ", ""), row.wanted.replace("Transfer tag: ", ""), row.ok));
    add("Frame rate", `${Number(film.fps.toFixed(3))} fps`, "As shot", null);
    add("Length", timecode(film.seconds, film.fps), "", null);
    add("Shots", String(film.picture.shots.length), "", null);
    $("#basis").textContent = PROFILES[profile].basis;
  }

  pin(finding, lane) {
    const share = finding.time / this.review.film.seconds;
    const button = el("button", "", { className: `pin ${finding.decision}`, type: "button", title: finding.title });
    button.setAttribute("aria-label", `${finding.title}, ${finding.at}`);
    button.style.left = `${share * 100}%`;
    const ring = svg("svg", { viewBox: "0 0 100 100", preserveAspectRatio: "none", "aria-hidden": "true" });
    ring.append(svg("path", { d: RING, "vector-effect": "non-scaling-stroke" }));
    button.append(ring);
    button.addEventListener("click", () => {
      this.jumpTo(finding.time);
      document.getElementById(`finding-${finding.id}`)?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    });
    lane.append(button);
  }

  drawStrip(findings) {
    const { film, captions, profile } = this.review;
    const place = (node, start, end) => {
      node.style.left = `${(start / film.seconds) * 100}%`;
      node.style.width = `${((end - start) / film.seconds) * 100}%`;
    };
    const picture = $("#lane-picture");
    picture.replaceChildren();
    for (const shot of film.picture.shots.slice(0, 400)) {
      const button = el("button", "", { className: "shot", type: "button" });
      button.setAttribute("aria-label", `Shot ${shot.number}, ${timecode(shot.start, film.fps)}`);
      place(button, shot.start, shot.end);
      const middle = (shot.start + shot.end) / 2;
      const inside = film.thumbs.filter((thumb) => thumb.time >= shot.start - 0.001 && thumb.time < shot.end);
      const best = (inside.length ? inside : film.thumbs).reduce((near, thumb) => (Math.abs(thumb.time - middle) < Math.abs(near.time - middle) ? thumb : near));
      const canvas = el("canvas", "", { width: best.image.width, height: best.image.height });
      canvas.getContext("2d").drawImage(best.image, 0, 0);
      button.append(canvas, el("span", String(shot.number)));
      button.addEventListener("click", () => this.jumpTo(shot.start));
      picture.append(button);
    }
    const sound = $("#lane-sound");
    sound.replaceChildren();
    if (film.sound) {
      const target = PROFILES[profile];
      const top = -5;
      const low = -45;
      const y = (value) => ((top - Math.max(low, Math.min(top, value))) / (top - low)) * 100;
      const curve = svg("svg", { class: "curve", viewBox: "0 0 100 100", preserveAspectRatio: "none", role: "img", "aria-label": `Loudness over time. Whole film ${film.sound.integrated?.toFixed(1)} LUFS, target ${target.loudness} LUFS.` });
      const height = Math.max(1.5, y(target.loudness - target.tolerance) - y(target.loudness + target.tolerance));
      curve.append(svg("rect", { x: 0, width: 100, y: y(target.loudness + target.tolerance), height, fill: "#a9cfc0" }));
      const points = film.sound.curve.map((value, second) => `${Math.min(100, ((second + 0.5) / film.seconds) * 100).toFixed(2)},${y(value).toFixed(2)}`);
      curve.append(svg("polyline", { points: points.join(" "), fill: "none", stroke: "#17211d", "stroke-width": 2, "vector-effect": "non-scaling-stroke" }));
      const label = el("span", `target ${target.loudness} LUFS`, { className: "target-label" });
      sound.append(curve, label);
    }
    const lane = $("#lane-captions");
    lane.replaceChildren();
    captions.slice(0, 400).forEach((caption) => {
      const bar = el("div", caption.text, { className: "caption-bar", title: caption.text });
      place(bar, caption.start, Math.min(caption.end, film.seconds));
      lane.append(bar);
    });
    if (!captions.length) {
      lane.append(el("div", "No captions added", { className: "caption-bar" }));
    }
    const lanes = { picture, sound, captions: lane, reviewer: picture };
    findings.filter((finding) => finding.time !== null).slice(0, 200).reverse().forEach((finding) => this.pin(finding, lanes[finding.desk]));
  }

  drawFindings(findings) {
    const list = $("#findings");
    const focused = document.activeElement?.closest?.("#findings") ? document.activeElement.id : "";
    list.replaceChildren();
    const open = findings.filter((finding) => finding.decision !== "accepted").length;
    $("#tally").textContent = findings.length ? `${open} open, ${findings.length - open} left as is` : "";
    if (!findings.length) {
      const item = el("li", "", { className: "empty" });
      item.append(el("h3", "Nothing to fix"), el("p", "Every check passed. Watch it once more yourself, then send it."));
      list.append(item);
    }
    for (const finding of findings) {
      const item = el("li", "", { className: finding.decision, id: `finding-${finding.id}` });
      const row = el("div", "", { className: "row" });
      if (finding.time === null) {
        row.append(el("span", finding.at, { className: "code" }));
      } else {
        const go = el("button", finding.at, { className: "go", type: "button", id: `go-${finding.id}` });
        go.setAttribute("aria-label", `Go to ${finding.at}`);
        go.addEventListener("click", () => this.jumpTo(finding.time));
        row.append(go);
      }
      row.append(el("h3", finding.title));
      item.append(row);
      if (finding.desk !== "reviewer") {
        item.append(el("p", `Measured: ${finding.measured}. Wanted: ${finding.wanted}.`), el("p", finding.fix, { className: "fix" }));
      }
      const choices = el("fieldset", "", { className: "choices" });
      choices.append(el("legend", `Decision for ${finding.title}`, { className: "hidden" }));
      for (const [key, name] of Object.entries(DECISIONS)) {
        const label = el("label");
        const input = el("input", "", { type: "radio", name: `decision-${finding.id}`, value: key, checked: finding.decision === key, id: `${finding.id}-${key}` });
        input.addEventListener("change", () => this.decide(finding.id, key));
        label.append(input, name);
        choices.append(label);
      }
      item.append(choices);
      if (finding.desk === "reviewer") {
        const remove = el("button", "Remove note", { className: "plain remove", type: "button" });
        remove.addEventListener("click", () => {
          this.review.removeNote(finding.id);
          this.render();
          $("#findings-heading").focus();
        });
        item.append(remove);
      }
      list.append(item);
    }
    if (focused) {
      document.getElementById(focused)?.focus();
    }
  }

  drawRequest(findings) {
    const { film, profile, opening } = this.review;
    const paper = $("#request");
    paper.replaceChildren(el("h3", film.name), el("p", `For ${PROFILES[profile].name}. ${film.width} × ${film.height}, ${Number(film.fps.toFixed(3))} fps, ${timecode(film.seconds, film.fps)}.`));
    if (opening) {
      paper.append(el("p", opening));
    }
    for (const key of ["must_fix", "recommended"]) {
      const group = findings.filter((finding) => finding.decision === key);
      if (!group.length) {
        continue;
      }
      paper.append(el("h4", `${DECISIONS[key]} (${group.length})`));
      const list = el("ol");
      for (const finding of group) {
        const item = el("li");
        item.append(el("b", finding.at), ` ${finding.ask}`);
        if (finding.desk !== "reviewer") {
          item.append(el("span", `Measured: ${finding.measured}. Wanted: ${finding.wanted}.`));
        }
        list.append(item);
      }
      paper.append(list);
    }
    if (!findings.some((finding) => finding.decision !== "accepted")) {
      paper.append(el("p", "Nothing to change. This film is cleared for delivery."));
    }
  }

  // ---- wiring ----

  start() {
    const destination = $("#destination");
    for (const [key, profile] of Object.entries(PROFILES)) {
      destination.append(el("option", profile.name, { value: key }));
    }
    destination.addEventListener("change", () => this.setDestination(destination.value));
    $("#film-file").addEventListener("change", (event) => {
      const [file] = event.target.files;
      event.target.value = "";
      if (file) {
        this.openFilm(file, file.name.replace(/\.[^.]+$/, ""));
      }
    });
    $("#caption-file").addEventListener("change", (event) => {
      const [file] = event.target.files;
      event.target.value = "";
      if (file) {
        this.openCaptions(file);
      }
    });
    addEventListener("dragover", (event) => event.preventDefault());
    addEventListener("drop", (event) => {
      event.preventDefault();
      const [file] = event.dataTransfer.files;
      if (file && /\.(srt|vtt)$/i.test(file.name)) {
        this.openCaptions(file);
      } else if (file) {
        this.openFilm(file, file.name.replace(/\.[^.]+$/, ""));
      }
    });
    const player = $("#player");
    const tick = () => {
      if (this.review) {
        const { film } = this.review;
        const frame = Math.min(film.frameCount - 1, Math.floor(player.currentTime * film.fps + 0.001));
        const code = timecode(frame / film.fps, film.fps);
        if ($("#clock").textContent !== code) {
          $("#clock").textContent = code;
          $("#note-time").textContent = code;
        }
        $("#playhead").style.left = `calc(84px + (100% - 84px) * ${player.currentTime / film.seconds})`;
      }
      requestAnimationFrame(tick);
    };
    tick();
    $("#note-form").addEventListener("submit", (event) => {
      event.preventDefault();
      if (!this.review) {
        return;
      }
      const { fps } = this.review.film;
      const result = this.addNote(Math.floor(player.currentTime * fps + 0.001) / fps, $("#note-text").value);
      if (result.ok) {
        $("#note-text").value = "";
      } else {
        this.say(result.reason, true);
      }
    });
    $("#copy").addEventListener("click", async () => {
      if (!this.review) {
        return;
      }
      try {
        await navigator.clipboard.writeText(this.review.requestText());
        $("#copied").textContent = "Copied";
      } catch {
        $("#copied").textContent = "Copying is blocked here. Use Save as text.";
      }
      setTimeout(() => { $("#copied").textContent = ""; }, 4000);
    });
    $("#save").addEventListener("click", () => {
      if (!this.review) {
        return;
      }
      const link = el("a", "", { href: URL.createObjectURL(new Blob([this.review.requestText()], { type: "text/markdown" })), download: "revision-request.md" });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    });
    this.openSample();
  }
}

export class App {
  static page = new Page();
}

if (typeof window !== "undefined" && document.querySelector("#film-sheet")) {
  App.page.start();
}
