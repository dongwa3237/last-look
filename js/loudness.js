// Measures program loudness the way ITU-R BS.1770 describes it: K-weighting, 400 ms
// blocks with 75% overlap, an absolute gate at -70 LUFS and a relative gate 10 LU lower
// than the ungated loudness. True peak uses 4x oversampling. Pure functions.

const ABSOLUTE_GATE = -70;

function shelf(rate) {
  const gain = 3.999843853973347;
  const q = 0.7071752369554196;
  const k = Math.tan((Math.PI * 1681.974450955533) / rate);
  const vh = 10 ** (gain / 20);
  const vb = vh ** 0.4996667741545416;
  const a0 = 1 + k / q + k * k;
  return {
    b: [(vh + (vb * k) / q + k * k) / a0, (2 * (k * k - vh)) / a0, (vh - (vb * k) / q + k * k) / a0],
    a: [(2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0],
  };
}

function highPass(rate) {
  const q = 0.5003270373238773;
  const k = Math.tan((Math.PI * 38.13547087602444) / rate);
  const a0 = 1 + k / q + k * k;
  return { b: [1, -2, 1], a: [(2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0] };
}

function filter(input, { b, a }) {
  const output = new Float32Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  for (let index = 0; index < input.length; index += 1) {
    const x = input[index];
    const y = b[0] * x + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    output[index] = y;
  }
  return output;
}

function toLufs(power) {
  return power > 0 ? -0.691 + 10 * Math.log10(power) : -Infinity;
}

function mean(list) {
  return list.length ? list.reduce((sum, value) => sum + value, 0) / list.length : 0;
}

function truePeak(channel) {
  const taps = 12;
  const phases = [];
  for (let phase = 1; phase < 4; phase += 1) {
    const kernel = [];
    let total = 0;
    for (let tap = 0; tap < taps * 2; tap += 1) {
      const x = tap - taps + 1 - phase / 4;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const window = 0.5 + 0.5 * Math.cos((Math.PI * x) / taps);
      kernel.push(sinc * window);
      total += sinc * window;
    }
    phases.push(kernel.map((value) => value / total));
  }
  let peak = 0;
  for (let index = 0; index < channel.length; index += 1) {
    peak = Math.max(peak, Math.abs(channel[index]));
  }
  // Only samples near the peak can hide a higher point between them.
  const floor = peak * 0.7;
  for (let index = taps; index < channel.length - taps; index += 1) {
    if (Math.abs(channel[index]) < floor && Math.abs(channel[index + 1]) < floor) {
      continue;
    }
    for (const kernel of phases) {
      let sum = 0;
      for (let tap = 0; tap < kernel.length; tap += 1) {
        sum += kernel[tap] * channel[index + tap - taps + 1];
      }
      peak = Math.max(peak, Math.abs(sum));
    }
  }
  return peak;
}

/**
 * Measure a program's sound.
 *
 * :param channels: One Float32Array per channel, in the usual L R C LFE Ls Rs order.
 * :param rate: Samples per second.
 * :return: Integrated loudness, true peak, a per-second short-term curve and silences.
 */
export function measureSound(channels, rate) {
  const hop = Math.round(rate / 10);
  const weights = channels.map((_, index) => (channels.length >= 6 ? [1, 1, 1, 0, 1.41, 1.41][index] ?? 0 : 1));
  const hops = Math.floor(channels[0].length / hop);
  const power = new Float64Array(hops);
  const raw = new Float64Array(hops);
  channels.forEach((channel, number) => {
    const weighted = filter(filter(channel, shelf(rate)), highPass(rate));
    for (let block = 0; block < hops; block += 1) {
      let sum = 0;
      let plain = 0;
      for (let index = block * hop; index < (block + 1) * hop; index += 1) {
        sum += weighted[index] * weighted[index];
        plain = Math.max(plain, Math.abs(channel[index]));
      }
      power[block] += (weights[number] * sum) / hop;
      raw[block] = Math.max(raw[block], plain);
    }
  });
  const windowed = (length) => {
    const list = [];
    for (let block = 0; block + length <= hops; block += 1) {
      list.push(mean(Array.from(power.subarray(block, block + length))));
    }
    return list;
  };
  const audible = windowed(4).filter((value) => toLufs(value) > ABSOLUTE_GATE);
  const relative = toLufs(mean(audible)) - 10;
  const integrated = toLufs(mean(audible.filter((value) => toLufs(value) > relative)));
  const curve = [];
  for (let second = 0; second * 10 < hops; second += 1) {
    const end = Math.min(hops, second * 10 + 20);
    const start = Math.max(0, end - 30);
    curve.push(Math.max(-70, toLufs(mean(Array.from(power.subarray(start, end))))));
  }
  const silences = [];
  let from = -1;
  for (let block = 0; block <= hops; block += 1) {
    const quiet = block < hops && raw[block] < 0.001;
    if (quiet && from < 0) {
      from = block;
    } else if (!quiet && from >= 0) {
      if (block - from >= 5) {
        silences.push({ start: from / 10, end: block / 10 });
      }
      from = -1;
    }
  }
  const peak = Math.max(...channels.map(truePeak));
  return {
    integrated: Number.isFinite(integrated) ? integrated : null,
    truePeak: peak > 0 ? 20 * Math.log10(peak) : null,
    curve,
    silences,
  };
}
