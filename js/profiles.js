// Where a film can be headed, and what each destination asks for. The page, the agents
// and the shared bridge action all read this one list.

export const LIMITS = { cps: 20, cjkCps: 12 };

export const PROFILES = {
  online: {
    name: "Online film",
    basis: "A common house target for web players, which turn louder films down.",
    loudness: -14,
    tolerance: 1,
    truePeak: -1,
    minHeight: 1080,
  },
  ebu: {
    name: "Broadcast, EBU R 128",
    basis: "EBU R 128 program loudness.",
    loudness: -23,
    tolerance: 0.5,
    truePeak: -1,
    minHeight: 1080,
  },
  atsc: {
    name: "Broadcast, ATSC A/85",
    basis: "ATSC A/85 program loudness.",
    loudness: -24,
    tolerance: 2,
    truePeak: -2,
    minHeight: 1080,
  },
};

const TRANSFERS = { 1: "BT.709", 4: "Gamma 2.2", 6: "BT.601", 8: "Linear", 13: "sRGB", 16: "PQ (HDR)", 18: "HLG (HDR)" };

/**
 * Name a color transfer code.
 *
 * :param code: The code from the file's color tag, or null.
 * :return: A readable name.
 */
export function transferName(code) {
  return code === null || code === undefined ? "none" : TRANSFERS[code] || `code ${code}`;
}

/**
 * Compare plain measurements with a destination. Used for a loaded film, and for another
 * site's agent that already has its own numbers.
 *
 * :param key: A key of PROFILES.
 * :param values: Any of integrated, truePeak, width, height and transfer.
 * :return: One row per measurement given: key, ok, measured, wanted, fix.
 */
export function compareDelivery(key, values) {
  const profile = PROFILES[key];
  const rows = [];
  if (Number.isFinite(values.integrated)) {
    const change = profile.loudness - values.integrated;
    rows.push({
      key: "loudness",
      ok: Math.abs(change) <= profile.tolerance + 0.049,
      measured: `${values.integrated.toFixed(1)} LUFS`,
      wanted: `${profile.loudness} LUFS, within ${profile.tolerance} LU`,
      fix: `${change > 0 ? "Raise" : "Lower"} the whole mix by ${Math.abs(change).toFixed(1)} dB.`,
      peakAfter: Number.isFinite(values.truePeak) ? values.truePeak + change : null,
    });
  }
  if (Number.isFinite(values.truePeak)) {
    rows.push({
      key: "peak",
      ok: values.truePeak <= profile.truePeak + 0.049,
      measured: `${values.truePeak.toFixed(1)} dBTP`,
      wanted: `${profile.truePeak} dBTP or lower`,
      fix: `Limit the peaks to ${profile.truePeak} dBTP.`,
    });
  }
  if (Number.isFinite(values.width) && Number.isFinite(values.height)) {
    const short = Math.min(values.width, values.height);
    rows.push({
      key: "size",
      ok: short >= profile.minHeight,
      measured: `${values.width} × ${values.height}`,
      wanted: `${profile.minHeight} lines or more on the short side`,
      fix: `Export at ${profile.minHeight} lines or more.`,
    });
  }
  if (values.transfer !== undefined) {
    rows.push({
      key: "color",
      ok: values.transfer === 1,
      measured: `Transfer tag: ${transferName(values.transfer)}`,
      wanted: "Transfer tag: BT.709",
      fix: "Export again with the BT.709 color tag. A wrong tag can shift contrast in some players.",
    });
  }
  return rows;
}

/**
 * Compare numbers another tool measured with a destination. The page and the shared
 * bridge both use it, so both give the same answer.
 *
 * :param input: destination, and any of integratedLufs, truePeakDbtp, width, height.
 * :return: Whether the film passes, and one row per measurement.
 */
export function deliveryAnswer(input) {
  const rows = compareDelivery(input.destination, { integrated: input.integratedLufs, truePeak: input.truePeakDbtp, width: input.width, height: input.height });
  if (!rows.length) {
    return { ok: false, reason: "Give at least one measurement: integratedLufs, truePeakDbtp, or width and height together.", field: "integratedLufs" };
  }
  return {
    ok: true,
    destination: PROFILES[input.destination].name,
    passes: rows.every((row) => row.ok),
    checks: rows.map((row) => ({ item: row.key, ok: row.ok, measured: row.measured, wanted: row.wanted, ...(row.ok ? {} : { fix: row.fix }) })),
  };
}
