// Finds cuts, black frames and held pictures from one small set of numbers per frame.
// Pure functions: capture.js makes the numbers in the browser, tests make them in Node.

const CUT_DIFF = 9;
const BLACK_MEAN = 7;
const HOLD_DIFF = 0.06;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
}

function segments(flags) {
  const list = [];
  let from = -1;
  for (let index = 0; index <= flags.length; index += 1) {
    if (index < flags.length && flags[index]) {
      if (from < 0) {
        from = index;
      }
    } else if (from >= 0) {
      list.push({ from, to: index });
      from = -1;
    }
  }
  return list;
}

/**
 * Work out the film's shots and picture faults.
 *
 * :param frames: Per frame, in order: time, mean (0 to 255) and diff, the average change
 *   from the frame before.
 * :param fps: Frames per second.
 * :return: Shots, cuts, black stretches and held stretches, in frames and seconds.
 */
export function measurePicture(frames, fps) {
  const total = frames.length;
  const place = ({ from, to }) => ({
    from,
    to,
    frames: to - from,
    start: frames[from].time,
    end: to < total ? frames[to].time : frames[total - 1].time + 1 / fps,
  });
  const dark = frames.map((frame) => frame.mean < BLACK_MEAN);
  const blacks = segments(dark).map(place);
  const cuts = [];
  for (let index = 1; index < total; index += 1) {
    if (dark[index] || dark[index - 1]) {
      if (dark[index - 1] && !dark[index] && frames[index].diff > CUT_DIFF) {
        cuts.push(index);
      }
      continue;
    }
    const around = [];
    for (let near = index - 6; near <= index + 6; near += 1) {
      if (near > 0 && near < total && near !== index) {
        around.push(frames[near].diff);
      }
    }
    if (frames[index].diff > CUT_DIFF && frames[index].diff > 3 * median(around)) {
      cuts.push(index);
    }
  }
  const still = frames.map((frame, index) => index > 0 && !dark[index] && frame.diff < HOLD_DIFF);
  const holds = segments(still)
    .map(({ from, to }) => place({ from: from - 1, to }))
    .filter((hold) => hold.frames >= Math.round(fps * 0.6));
  const edges = [0, ...cuts, total];
  const shots = [];
  for (let index = 0; index + 1 < edges.length; index += 1) {
    if (edges[index + 1] > edges[index]) {
      shots.push({ number: shots.length + 1, ...place({ from: edges[index], to: edges[index + 1] }) });
    }
  }
  return {
    shots,
    cuts: cuts.map((index) => ({ frame: index, time: frames[index].time })),
    blacks: blacks.map((black) => ({ ...black, edge: black.from === 0 || black.to === total })),
    holds,
  };
}
