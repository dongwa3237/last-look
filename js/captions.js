// Reads SRT and WebVTT captions and checks their timing against the film's cuts.

const CUE = /(\d+:)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->\s*(\d+:)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;
const NEAR_CUT = 6;

function seconds(hours, minutes, whole, part) {
  return (parseInt(hours || "0", 10) * 60 + Number(minutes)) * 60 + Number(whole) + Number(part.padEnd(3, "0")) / 1000;
}

/**
 * Read captions.
 *
 * :param text: The file's text, SRT or WebVTT.
 * :return: Captions with number, start, end and text, in time order.
 */
export function readCaptions(text) {
  const list = [];
  for (const block of text.replace(/\r/g, "").split(/\n\s*\n/)) {
    const lines = block.split("\n");
    const at = lines.findIndex((line) => CUE.test(line));
    if (at < 0) {
      continue;
    }
    const match = lines[at].match(CUE);
    list.push({
      start: seconds(match[1], match[2], match[3], match[4]),
      end: seconds(match[5], match[6], match[7], match[8]),
      text: lines.slice(at + 1).join("\n").replace(/<[^>]+>/g, "").trim(),
    });
  }
  list.sort((a, b) => a.start - b.start);
  return list.map((caption, index) => ({ number: index + 1, ...caption }));
}

/**
 * Check captions against the cuts and a reading speed.
 *
 * :param captions: Captions from readCaptions.
 * :param film: cuts (seconds), fps, seconds, and limits with cps and cjkCps.
 * :return: Problems, each with the caption number, kind, time and numbers.
 */
export function checkCaptions(captions, { cuts, fps, seconds: length, limits }) {
  const problems = [];
  captions.forEach((caption, index) => {
    const frames = (time) => Math.round(time * fps);
    for (const cut of cuts) {
      const early = frames(cut) - frames(caption.start);
      if (early > 0 && early <= NEAR_CUT) {
        problems.push({ caption, kind: "early", time: caption.start, frames: early, cut });
      }
      const late = frames(caption.end) - frames(cut);
      if (late > 0 && late <= NEAR_CUT && caption.start < cut) {
        problems.push({ caption, kind: "hangs", time: cut, frames: late, cut });
      }
    }
    const plain = caption.text.replace(/\s+/g, " ");
    const cjk = (plain.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) || []).length > plain.length / 3;
    const limit = cjk ? limits.cjkCps : limits.cps;
    const speed = plain.length / Math.max(0.01, caption.end - caption.start);
    if (speed > limit) {
      problems.push({ caption, kind: "fast", time: caption.start, speed, limit });
    }
    const next = captions[index + 1];
    if (next && next.start < caption.end - 0.001) {
      problems.push({ caption, kind: "overlap", time: next.start, next: next.number });
    }
    if (caption.end > length + 0.05) {
      problems.push({ caption, kind: "past-end", time: caption.end });
    }
  });
  return problems;
}
