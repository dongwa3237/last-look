// Reads the parts of an MP4 or MOV file a delivery check needs: picture size, frame
// times, color tags, codec settings and where each compressed frame sits in the file.
// Pure functions on an ArrayBuffer, so Node tests can run them.

const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl", "edts"]);

function boxes(view, start, end) {
  const found = [];
  let at = start;
  while (at + 8 <= end) {
    let size = view.getUint32(at);
    const type = String.fromCharCode(view.getUint8(at + 4), view.getUint8(at + 5), view.getUint8(at + 6), view.getUint8(at + 7));
    let header = 8;
    if (size === 1) {
      size = Number(view.getBigUint64(at + 8));
      header = 16;
    } else if (size === 0) {
      size = end - at;
    }
    if (size < header || at + size > end) {
      break;
    }
    found.push({ type, start: at + header, end: at + size });
    at += size;
  }
  return found;
}

function tree(view, start, end) {
  const node = {};
  for (const box of boxes(view, start, end)) {
    const value = CONTAINERS.has(box.type) ? { ...box, ...tree(view, box.start, box.end) } : box;
    (node[box.type] ||= []).push(value);
  }
  return node;
}

function hex2(value) {
  return value.toString(16).padStart(2, "0");
}

function hevcCodec(type, view, at) {
  const first = view.getUint8(at + 1);
  const space = ["", "A", "B", "C"][first >> 6];
  const tier = (first >> 5) & 1 ? "H" : "L";
  let flags = view.getUint32(at + 2);
  let reversed = 0;
  for (let bit = 0; bit < 32; bit += 1) {
    reversed = (reversed << 1) | (flags & 1);
    flags >>>= 1;
  }
  const constraints = [];
  for (let index = 0; index < 6; index += 1) {
    constraints.push(view.getUint8(at + 6 + index));
  }
  while (constraints.length && constraints[constraints.length - 1] === 0) {
    constraints.pop();
  }
  const tail = constraints.map((value) => `.${value.toString(16)}`).join("");
  return `${type}.${space}${first & 31}.${(reversed >>> 0).toString(16)}.${tier}${view.getUint8(at + 12)}${tail}`;
}

function sampleEntry(view, stsd) {
  const at = stsd.start + 8;
  const size = view.getUint32(at);
  const type = String.fromCharCode(...[4, 5, 6, 7].map((offset) => view.getUint8(at + offset)));
  return { type, start: at + 8, end: at + size };
}

function videoEntry(view, buffer, entry) {
  const info = {
    type: entry.type,
    width: view.getUint16(entry.start + 24),
    height: view.getUint16(entry.start + 26),
    codec: entry.type,
    description: null,
    color: null,
  };
  for (const box of boxes(view, entry.start + 78, entry.end)) {
    if (box.type === "avcC") {
      info.description = new Uint8Array(buffer.slice(box.start, box.end));
      info.codec = `${entry.type}.${hex2(view.getUint8(box.start + 1))}${hex2(view.getUint8(box.start + 2))}${hex2(view.getUint8(box.start + 3))}`;
    } else if (box.type === "hvcC") {
      info.description = new Uint8Array(buffer.slice(box.start, box.end));
      info.codec = hevcCodec(entry.type, view, box.start);
    } else if (box.type === "av1C") {
      const second = view.getUint8(box.start + 1);
      const third = view.getUint8(box.start + 2);
      const depth = (third >> 6) & 1 ? 10 : 8;
      info.codec = `av01.${second >> 5}.${String(second & 31).padStart(2, "0")}${third >> 7 ? "H" : "M"}.${String(depth).padStart(2, "0")}`;
    } else if (box.type === "vpcC") {
      const parts = [view.getUint8(box.start + 4), view.getUint8(box.start + 5), view.getUint8(box.start + 6) >> 4];
      info.codec = `vp09.${parts.map((part) => String(part).padStart(2, "0")).join(".")}`;
    } else if (box.type === "colr") {
      const kind = String.fromCharCode(...[0, 1, 2, 3].map((offset) => view.getUint8(box.start + offset)));
      if (kind === "nclx" || kind === "nclc") {
        info.color = {
          primaries: view.getUint16(box.start + 4),
          transfer: view.getUint16(box.start + 6),
          matrix: view.getUint16(box.start + 8),
        };
      }
    }
  }
  return info;
}

function runs(view, box) {
  const list = [];
  const count = view.getUint32(box.start + 4);
  for (let index = 0; index < count; index += 1) {
    list.push([view.getUint32(box.start + 8 + index * 8), view.getInt32(box.start + 12 + index * 8)]);
  }
  return list;
}

function samples(view, stbl, timescale, startOffset) {
  const stsz = stbl.stsz[0];
  const fixed = view.getUint32(stsz.start + 4);
  const count = view.getUint32(stsz.start + 8);
  const wide = Boolean(stbl.co64);
  const chunkBox = wide ? stbl.co64[0] : stbl.stco[0];
  const chunkCount = view.getUint32(chunkBox.start + 4);
  const stsc = stbl.stsc[0];
  const stscCount = view.getUint32(stsc.start + 4);
  const rules = [];
  for (let index = 0; index < stscCount; index += 1) {
    rules.push([view.getUint32(stsc.start + 8 + index * 12), view.getUint32(stsc.start + 12 + index * 12)]);
  }
  const keys = new Set();
  if (stbl.stss) {
    const keyCount = view.getUint32(stbl.stss[0].start + 4);
    for (let index = 0; index < keyCount; index += 1) {
      keys.add(view.getUint32(stbl.stss[0].start + 8 + index * 4) - 1);
    }
  }
  const list = [];
  let rule = 0;
  for (let chunk = 0; chunk < chunkCount && list.length < count; chunk += 1) {
    while (rule + 1 < rules.length && rules[rule + 1][0] <= chunk + 1) {
      rule += 1;
    }
    let offset = wide ? Number(view.getBigUint64(chunkBox.start + 8 + chunk * 8)) : view.getUint32(chunkBox.start + 8 + chunk * 4);
    for (let part = 0; part < rules[rule][1] && list.length < count; part += 1) {
      const size = fixed || view.getUint32(stsz.start + 12 + list.length * 4);
      list.push({ offset, size, key: !stbl.stss || keys.has(list.length) });
      offset += size;
    }
  }
  let index = 0;
  let decode = 0;
  for (const [repeat, delta] of runs(view, stbl.stts[0])) {
    for (let step = 0; step < repeat && index < list.length; step += 1) {
      list[index].decode = decode;
      list[index].duration = delta;
      decode += delta;
      index += 1;
    }
  }
  if (stbl.ctts) {
    index = 0;
    for (const [repeat, shift] of runs(view, stbl.ctts[0])) {
      for (let step = 0; step < repeat && index < list.length; step += 1) {
        list[index].shift = shift;
        index += 1;
      }
    }
  }
  for (const sample of list) {
    sample.time = (sample.decode + (sample.shift || 0) - startOffset) / timescale;
    sample.seconds = sample.duration / timescale;
  }
  return list;
}

function editStart(view, trak) {
  const elst = trak.edts?.[0]?.elst?.[0];
  if (!elst) {
    return 0;
  }
  const version = view.getUint8(elst.start);
  const count = view.getUint32(elst.start + 4);
  for (let index = 0; index < count; index += 1) {
    const at = elst.start + 8 + index * (version === 1 ? 20 : 12);
    const media = version === 1 ? Number(view.getBigInt64(at + 8)) : view.getInt32(at + 4);
    if (media >= 0) {
      return media;
    }
  }
  return 0;
}

/**
 * Read an MP4 or MOV file.
 *
 * :param buffer: The file as an ArrayBuffer.
 * :return: The video track with its samples, and the audio track's format, or null each.
 * :raises Error: When the file is not an MP4 or MOV with a plain index.
 */
export function readMp4(buffer) {
  const view = new DataView(buffer);
  const root = tree(view, 0, buffer.byteLength);
  if (!root.moov) {
    throw new Error("This is not an MP4 or MOV file, or its index is missing. Export a review copy as MP4 (H.264) and try that.");
  }
  if (root.moof) {
    throw new Error("This is a fragmented MP4. Export a normal MP4 (H.264) and try that.");
  }
  const result = { video: null, audio: null };
  for (const trak of root.moov[0].trak || []) {
    const mdia = trak.mdia[0];
    const hdlr = mdia.hdlr[0];
    const kind = String.fromCharCode(...[8, 9, 10, 11].map((offset) => view.getUint8(hdlr.start + offset)));
    const mdhd = mdia.mdhd[0];
    const long = view.getUint8(mdhd.start) === 1;
    const timescale = view.getUint32(mdhd.start + (long ? 20 : 12));
    const stbl = mdia.minf[0].stbl[0];
    const entry = sampleEntry(view, stbl.stsd[0]);
    if (kind === "vide" && !result.video) {
      const list = samples(view, stbl, timescale, editStart(view, trak));
      const seconds = list.reduce((sum, sample) => sum + sample.seconds, 0);
      result.video = {
        ...videoEntry(view, buffer, entry),
        samples: list,
        seconds,
        fps: seconds ? list.length / seconds : 0,
      };
    } else if (kind === "soun" && !result.audio) {
      result.audio = {
        type: entry.type,
        channels: view.getUint16(entry.start + 16),
        sampleRate: view.getUint32(entry.start + 24) >>> 16 || timescale,
      };
    }
  }
  if (!result.video) {
    throw new Error("This file has no picture track.");
  }
  return result;
}
