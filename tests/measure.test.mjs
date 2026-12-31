import test from "node:test";
import assert from "node:assert/strict";
import { measureSound } from "../js/loudness.js";
import { measurePicture } from "../js/picture.js";
import { readCaptions, checkCaptions } from "../js/captions.js";
import { compareDelivery } from "../js/profiles.js";
import { Review, timecode } from "../js/review.js";

function tone(level, seconds, rate = 48000, hertz = 997) {
  const data = new Float32Array(rate * seconds);
  const gain = 10 ** (level / 20);
  for (let index = 0; index < data.length; index += 1) {
    data[index] = gain * Math.sin((2 * Math.PI * hertz * index) / rate);
  }
  return data;
}

test("a stereo 997 Hz tone at -23 dBFS reads -23 LUFS at 48 and 44.1 kHz", () => {
  for (const rate of [48000, 44100]) {
    const side = tone(-23, 20, rate);
    assert.ok(Math.abs(measureSound([side, side], rate).integrated + 23) < 0.1);
  }
});

test("quiet passages do not drag the loudness down", () => {
  const loud = tone(-23, 20);
  const quiet = tone(-60, 20);
  const joined = new Float32Array(loud.length + quiet.length);
  joined.set(loud);
  joined.set(quiet, loud.length);
  assert.ok(Math.abs(measureSound([joined, joined], 48000).integrated + 23) < 0.2);
});

test("true peak finds a peak that sits between samples", () => {
  const rate = 48000;
  const data = new Float32Array(rate);
  for (let index = 0; index < rate; index += 1) {
    data[index] = 0.5 * Math.sin((2 * Math.PI * 12000 * index) / rate + Math.PI / 4);
  }
  const { truePeak } = measureSound([data], rate);
  assert.ok(Math.abs(truePeak - 20 * Math.log10(0.5)) < 0.3, String(truePeak));
});

test("silence is found and placed", () => {
  const data = tone(-20, 6);
  data.fill(0, 48000 * 2, 48000 * 3);
  const [gap] = measureSound([data, data], 48000).silences;
  assert.deepEqual([gap.start, gap.end], [2, 3]);
});

function frameList(parts) {
  const frames = [];
  for (const [count, mean, move, jump = 40] of parts) {
    for (let index = 0; index < count; index += 1) {
      frames.push({ time: frames.length / 24, mean, diff: index === 0 && frames.length ? jump : move });
    }
  }
  return frames;
}

test("cuts, a two-frame black flash and a held picture are found on the exact frame", () => {
  const picture = measurePicture(frameList([[48, 120, 1], [48, 90, 1], [2, 0, 0], [48, 100, 1], [30, 100, 0, 0]]), 24);
  assert.deepEqual(picture.cuts.map((cut) => cut.frame), [48, 98]);
  assert.deepEqual(picture.blacks.map((black) => [black.from, black.frames, black.edge]), [[96, 2, false]]);
  assert.equal(picture.holds.length, 1);
  assert.equal(picture.holds[0].to, 176);
  assert.equal(picture.shots.length, 3);
});

test("fast movement is not taken for a cut, and fades at the ends are not faults", () => {
  const picture = measurePicture(frameList([[12, 0, 0], [60, 120, 14], [12, 0, 0]]), 24);
  assert.equal(picture.cuts.length, 1);
  assert.ok(picture.blacks.every((black) => black.edge));
});

test("captions: early start, long hang, reading speed and overlap", () => {
  const captions = readCaptions("1\n00:00:01,875 --> 00:00:04,125\nA slow morning.\n\n2\n00:00:04,000 --> 00:00:04,500\nThis line is far too long to read in half a second.\n");
  const kinds = checkCaptions(captions, { cuts: [2, 4], fps: 24, seconds: 10, limits: { cps: 20, cjkCps: 12 } }).map((problem) => `${problem.caption.number}-${problem.kind}`);
  assert.deepEqual(kinds, ["1-early", "1-hangs", "1-overlap", "2-fast"]);
});

test("WebVTT without hours is read", () => {
  assert.equal(readCaptions("WEBVTT\n\n00:01.000 --> 00:02.500\nHello")[0].end, 2.5);
});

test("the same mix passes for one destination and fails for another", () => {
  const passes = (key) => compareDelivery(key, { integrated: -23.2 })[0].ok;
  assert.equal(passes("ebu"), true);
  assert.equal(passes("online"), false);
  assert.match(compareDelivery("online", { integrated: -21 })[0].fix, /Raise the whole mix by 7\.0 dB/);
});

function film() {
  return {
    name: "Test", seconds: 8, fps: 24, width: 1920, height: 1080, codec: "avc1", transfer: 13,
    sound: { integrated: -21, truePeak: -9, curve: [], silences: [] },
    picture: measurePicture(frameList([[96, 120, 1], [2, 0, 0], [94, 100, 1]]), 24),
  };
}

test("an agent can reword a request but cannot drop, add or renumber findings", () => {
  const review = new Review(film());
  const before = review.findings().map((finding) => finding.id);
  assert.deepEqual(before.sort(), ["black-1", "delivery-color", "delivery-loudness"]);
  assert.equal(review.wordRequest({ items: [{ id: "made-up", ask: "x" }] }).ok, false);
  const done = review.wordRequest({ opening: "Hi Mina.", items: [{ id: "black-1", ask: "Please close the gap here." }] });
  assert.match(done.request, /00:00:04:00\*\* Please close the gap here\.\n {3}Measured: 2 black frames/);
  assert.match(done.request, /-21\.0 LUFS/);
});

test("decisions, notes and refusals", () => {
  const review = new Review(film());
  assert.equal(review.decide("nope", "accepted").ok, false);
  assert.equal(review.decide("black-1", "accepted").ok, true);
  assert.doesNotMatch(review.requestText(), /black frame/);
  assert.equal(review.addNote(99, "x").field, "seconds");
  assert.equal(review.addNote(1, " ").field, "text");
  assert.equal(review.addNote(1, "The suitcase changes shape.", "must_fix").id, "note-1");
  assert.match(review.requestText(), /suitcase/);
  assert.equal(timecode(4.0416667, 24), "00:00:04:01");
});

test("reworded text never outlives the fix it was written for", () => {
  const review = new Review(film());
  review.wordRequest({ opening: "Hi Mina.", items: [{ id: "delivery-loudness", ask: "Raise the mix by 7.0 dB to reach -14 LUFS." }, { id: "black-1", ask: "Please close the gap." }] });
  review.setProfile("ebu");
  const text = review.requestText();
  assert.doesNotMatch(text, /-14 LUFS/);
  assert.match(text, /Lower the whole mix by 2\.0 dB/);
  assert.match(text, /Please close the gap/);
  review.setProfile("online");
  assert.match(review.requestText(), /to reach -14 LUFS/);
});

test("rewording one item keeps the others, and says what still has the page's wording", () => {
  const review = new Review(film());
  const first = review.wordRequest({ opening: "Hi Mina.", items: [{ id: "black-1", ask: "Please close the gap." }] });
  assert.deepEqual(first.notReworded.sort(), ["delivery-color", "delivery-loudness"]);
  const second = review.wordRequest({ opening: "", items: [{ id: "delivery-loudness", ask: "Please raise the mix by 7.0 dB." }] });
  assert.deepEqual(second.notReworded, ["delivery-color"]);
  assert.match(second.request, /Hi Mina\./);
  assert.match(second.request, /Please close the gap/);
});
