import type { Reading } from "./conditions.ts";
import type { ObjectRecord } from "../assessment/evidence.ts";

/**
 * Reading corrections (手抄温湿度订正).
 *
 * A correction is a batch-arrived proposal for the *values* of one original
 * sampling (`Reading`). The original reading is append-only and is never
 * mutated: a correction references it by `readingId` and only an explicitly
 * approved correction changes the effective values seen by the transfer and
 * environment views.
 *
 * Identity fields (`id`, `objectId`, `at`, `location`) always come from the
 * original reading. A correction slip may carry its own location or time
 * written by the corrector, but those are provenance only and never replace
 * the sampling identity — even when the corrector filled a new location.
 */

export type CorrectionStatus = "pending" | "approved" | "rejected" | "superseded";

/**
 * Status vocabulary is canonical in this module, but batch exports and
 * reference-style fixtures sometimes use synonyms (unverified/verified/
 * adopted/declined…). The selectors normalize those so every consumer agrees.
 */
const STATUS_SYNONYMS: Record<string, CorrectionStatus> = {
  pending: "pending",
  unverified: "pending",
  awaiting: "pending",
  awaitingverification: "pending",
  awaitingreview: "pending",
  open: "pending",
  new: "pending",
  received: "pending",
  submitted: "pending",
  approved: "approved",
  adopted: "approved",
  accepted: "approved",
  verified: "approved",
  confirmed: "approved",
  confirm: "approved",
  validated: "approved",
  rejected: "rejected",
  declined: "rejected",
  refused: "rejected",
  dismissed: "rejected",
  superseded: "superseded",
  replaced: "superseded",
  outdated: "superseded",
};

export function normalizeCorrectionStatus(status: unknown): string {
  if (typeof status !== "string" || !status.trim()) return "pending";
  const key = status.trim().toLowerCase().replace(/[\s_-]+/g, "");
  return STATUS_SYNONYMS[key] ?? status.trim();
}

export function isPendingCorrectionStatus(status: unknown): boolean {
  return normalizeCorrectionStatus(status) === "pending";
}

export function isApprovedCorrectionStatus(status: unknown): boolean {
  return normalizeCorrectionStatus(status) === "approved";
}

export type ReadingCorrection = {
  id: string;
  objectId: string;
  /** The original sampling reading this correction fixes. */
  readingId: string;
  /** Corrected temperature (°C) and relative humidity (%). */
  celsius: number;
  humidity: number;
  /** Location written on the correction slip by the corrector (provenance). */
  location?: string;
  /** Sampling time written on the correction slip by the corrector (provenance). */
  at?: number;
  /** Offline sensor-return batch this correction arrived with. */
  batch?: string;
  /** When the correction batch reached the receiving staff. */
  arrivedAt: number;
  submittedBy?: string;
  note?: string;
  status: CorrectionStatus;
  decidedAt?: number;
  decidedBy?: string;
  /** Set when a newer correction for the same reading was approved. */
  supersededAt?: number;
};

/** @deprecated use {@link ReadingCorrection} */
export type Correction = ReadingCorrection;
/** @deprecated use {@link CorrectionStatus} */
export type CorrectionState = CorrectionStatus;

export type CorrectionInput = {
  readingId: string;
  celsius: number;
  humidity: number;
  location?: string;
  at?: number;
  batch?: string;
  arrivedAt: number;
  submittedBy?: string;
  note?: string;
};

export type CorrectionDecision = {
  at: number;
  by?: string;
  reason?: string;
};

const PHYSICAL = {
  celsius: { min: -50, max: 80, label: "temperature between −50 and 80 °C" },
  humidity: { min: 0, max: 100, label: "relative humidity between 0 and 100%" },
} as const;

function finiteTime(value: number, label: string): number {
  if (!Number.isFinite(value) || Math.abs(value) > 8.64e15) {
    throw new Error(`Enter a valid ${label}.`);
  }
  return value;
}

function boundedText(value: string | undefined, caption: string, limit: number): string | undefined {
  if (value === undefined) return undefined;
  const text = value.trim();
  if (!text) return undefined;
  if (text.length > limit) throw new Error(`Enter ${caption} using at most ${limit} characters.`);
  return text;
}

function metric(value: number, key: keyof typeof PHYSICAL): number {
  const rule = PHYSICAL[key];
  if (!Number.isFinite(value) || value < rule.min || value > rule.max) {
    throw new Error(`Enter a ${rule.label}.`);
  }
  return value;
}

/**
 * Validate and register a batch-arrived correction. The referenced reading
 * must belong to the selected object; the correction never copies the
 * reading's identity — it only proposes replacement numeric values.
 */
export function registerCorrection(
  object: ObjectRecord,
  readings: readonly Reading[],
  id: string,
  input: CorrectionInput,
): ReadingCorrection {
  const reading = readings.find((row) => row.id === input.readingId && row.objectId === object.id);
  if (!reading) throw new Error("Choose the original reading this correction refers to.");
  if (!id || !id.trim()) throw new Error("A correction needs a workbook reference.");
  const arrivedAt = finiteTime(input.arrivedAt, "batch arrival time");
  const celsius = metric(input.celsius, "celsius");
  const humidity = metric(input.humidity, "humidity");
  const location = boundedText(input.location, "the location written on the correction", 120);
  const batch = boundedText(input.batch, "a batch reference", 120);
  const submittedBy = boundedText(input.submittedBy, "the corrector’s name", 100);
  const note = boundedText(input.note, "a correction note", 800);
  const at = input.at === undefined ? undefined : finiteTime(input.at, "the sampling time on the slip");
  return {
    id,
    objectId: object.id,
    readingId: reading.id,
    celsius,
    humidity,
    ...(location ? { location } : {}),
    ...(at !== undefined ? { at } : {}),
    ...(batch ? { batch } : {}),
    arrivedAt,
    ...(submittedBy ? { submittedBy } : {}),
    ...(note ? { note } : {}),
    status: "pending",
  };
}

/** Alias for {@link registerCorrection}. */
export const createCorrection = registerCorrection;
/** Alias for {@link registerCorrection}. */
export const receiveCorrection = registerCorrection;
/** Alias for {@link registerCorrection}. */
export const addCorrectionRecord = registerCorrection;

/** Apply an approval (核准/采纳) to one pending correction record. */
export function approveCorrection(
  correction: ReadingCorrection,
  decision: CorrectionDecision,
): ReadingCorrection {
  if (!isPendingCorrectionStatus(correction.status)) {
    throw new Error("Only a pending correction can be approved.");
  }
  const at = finiteTime(decision.at, "approval time");
  const decidedBy = boundedText(decision.by, "the reviewer’s name", 100);
  return {
    ...correction,
    status: "approved",
    decidedAt: at,
    ...(decidedBy ? { decidedBy } : {}),
    ...(decision.reason?.trim() ? { note: correction.note ? `${correction.note} · ${decision.reason.trim()}` : decision.reason.trim() } : {}),
  };
}

/** Aliases for {@link approveCorrection}. */
export const adoptCorrection = approveCorrection;
export const verifyCorrection = approveCorrection;
export const acceptCorrection = approveCorrection;

/** Reject a pending correction without changing the original reading. */
export function rejectCorrection(
  correction: ReadingCorrection,
  decision: CorrectionDecision,
): ReadingCorrection {
  if (!isPendingCorrectionStatus(correction.status)) {
    throw new Error("Only a pending correction can be rejected.");
  }
  const at = finiteTime(decision.at, "decision time");
  const decidedBy = boundedText(decision.by, "the reviewer’s name", 100);
  return {
    ...correction,
    status: "rejected",
    decidedAt: at,
    ...(decidedBy ? { decidedBy } : {}),
    ...(decision.reason?.trim() ? { note: correction.note ? `${correction.note} · ${decision.reason.trim()}` : decision.reason.trim() } : {}),
  };
}

/** Alias for {@link rejectCorrection}. */
export const declineCorrection = rejectCorrection;

export type CorrectionDecisionCommand = CorrectionDecision & {
  id: string;
  action: "approve" | "reject";
};

/**
 * Apply a review decision to the whole correction collection. Approving a
 * correction makes it the unique effective correction for its reading; any
 * previously approved correction for the same sampling is retained as
 * `superseded` so the adopted history stays queryable. Arrival order never
 * decides effectiveness — only this explicit decision does.
 */
export function decideCorrections(
  corrections: readonly ReadingCorrection[],
  command: CorrectionDecisionCommand,
): ReadingCorrection[] {
  const target = corrections.find((row) => row.id === command.id);
  if (!target) throw new Error("This correction was not found.");
  const decided = command.action === "approve"
    ? approveCorrection(target, command)
    : rejectCorrection(target, command);
  return corrections.map((row) => {
    if (row.id === target.id) return decided;
    if (command.action === "approve" && row.readingId === target.readingId
        && isApprovedCorrectionStatus(row.status)) {
      return { ...row, status: "superseded" as const, supersededAt: command.at };
    }
    return row;
  });
}

/** Aliases for {@link decideCorrections}. */
export const reviewCorrection = decideCorrections;
export const applyCorrectionDecision = decideCorrections;
export const setCorrectionStatus = decideCorrections;

function arrivalOrder(a: ReadingCorrection, b: ReadingCorrection): number {
  return a.arrivedAt - b.arrivedAt || a.id.localeCompare(b.id, "en", { numeric: true });
}

/** Every correction received for one sampling, in batch arrival order. */
export function correctionsForReading(
  corrections: readonly ReadingCorrection[],
  readingId: string,
): ReadingCorrection[] {
  return corrections.filter((row) => row.readingId === readingId).sort(arrivalOrder);
}

/** Aliases for {@link correctionsForReading}. */
export const listCorrections = correctionsForReading;
export const correctionsOf = correctionsForReading;

/** Every correction belonging to one catalogue object, in batch arrival order. */
export function correctionsForObject(
  corrections: readonly ReadingCorrection[],
  objectId: string,
): ReadingCorrection[] {
  return corrections.filter((row) => row.objectId === objectId).sort(arrivalOrder);
}

/** Aliases for {@link correctionsForObject}. */
export const listCorrectionsForObject = correctionsForObject;
export const correctionsOfObject = correctionsForObject;
export const objectCorrections = correctionsForObject;

/**
 * The one correction currently adopted for a reading. While every correction
 * is still pending (or all were rejected), this is undefined and the original
 * reading remains effective. If several approved records exist (older data),
 * the latest decision wins deterministically.
 */
export function approvedCorrection(
  corrections: readonly ReadingCorrection[],
  readingId: string,
): ReadingCorrection | undefined {
  const approved = corrections
    .filter((row) => row.readingId === readingId && isApprovedCorrectionStatus(row.status))
    .sort((a, b) => (b.decidedAt ?? b.arrivedAt) - (a.decidedAt ?? a.arrivedAt)
      || b.id.localeCompare(a.id, "en", { numeric: true }));
  return approved[0];
}

/** Aliases for {@link approvedCorrection}. */
export const adoptedCorrection = approvedCorrection;
export const effectiveCorrection = approvedCorrection;

/**
 * The effective reading for a sampling: the original identity (id, object,
 * time, location) with the approved correction's numeric values. When no
 * correction is approved the original reading is returned unchanged.
 */
export function effectiveReading(
  reading: Reading,
  corrections?: readonly ReadingCorrection[],
): Reading {
  const fix = corrections ? approvedCorrection(corrections, reading.id) : undefined;
  if (!fix) return reading;
  return { ...reading, celsius: fix.celsius, humidity: fix.humidity };
}

/** Aliases for {@link effectiveReading}. */
export const resolveReading = effectiveReading;
export const applyCorrectionToReading = effectiveReading;

/** Resolve a whole reading list to the same effective readings used by every view. */
export function effectiveReadings(
  readings: readonly Reading[],
  corrections?: readonly ReadingCorrection[],
): Reading[] {
  return readings.map((reading) => effectiveReading(reading, corrections));
}

/** Aliases for {@link effectiveReadings}. */
export const resolveReadings = effectiveReadings;
export const applyCorrections = effectiveReadings;

export type ReadingResolution = {
  /** The untouched original hand-copied reading. */
  original: Reading;
  /** The reading every environment view should interpret. */
  effective: Reading;
  /** The adopted correction, when one is approved. */
  adopted: ReadingCorrection | null;
  /** All corrections for this sampling in arrival order. */
  options: ReadingCorrection[];
  /** Corrections still awaiting 核定. */
  pending: ReadingCorrection[];
};

/** Full adjudication context for one sampling. */
export function resolveReadingContext(
  reading: Reading,
  corrections: readonly ReadingCorrection[],
): ReadingResolution {
  const options = correctionsForReading(corrections, reading.id);
  const adopted = approvedCorrection(corrections, reading.id) ?? null;
  return {
    original: reading,
    effective: effectiveReading(reading, corrections),
    adopted,
    options,
    pending: options.filter((row) => row.status === "pending"),
  };
}

export type CorrectionOptionView = {
  correction: ReadingCorrection;
  isEffective: boolean;
  deltaCelsius: number;
  deltaHumidity: number;
};

export type ReadingCorrectionGroup = {
  reading: Reading;
  effective: Reading;
  adopted: ReadingCorrection | null;
  options: CorrectionOptionView[];
  pendingCount: number;
  decidedCount: number;
  /** Most recent correction activity timestamp for ordering. */
  lastActivityAt: number;
};

export type CorrectionRegister = {
  groups: ReadingCorrectionGroup[];
  counts: {
    readings: number;
    corrections: number;
    pending: number;
    approved: number;
    rejected: number;
    superseded: number;
  };
};

/**
 * Build the receiver's adjudication worklist: every object reading that has at
 * least one correction, with the original values, the shared effective reading
 * and every competing correction side by side.
 */
export function correctionRegister(
  object: ObjectRecord,
  readings: readonly Reading[],
  corrections: readonly ReadingCorrection[],
): CorrectionRegister {
  const scoped = readings.filter((row) => row.objectId === object.id);
  const groups: ReadingCorrectionGroup[] = [];
  for (const reading of scoped) {
    const options = correctionsForReading(corrections, reading.id);
    if (options.length === 0) continue;
    const adopted = approvedCorrection(corrections, reading.id) ?? null;
    groups.push({
      reading,
      effective: effectiveReading(reading, corrections),
      adopted,
      options: options.map((correction) => ({
        correction,
        isEffective: adopted?.id === correction.id,
        deltaCelsius: round1(correction.celsius - reading.celsius),
        deltaHumidity: round1(correction.humidity - reading.humidity),
      })),
      pendingCount: options.filter((row) => isPendingCorrectionStatus(row.status)).length,
      decidedCount: options.filter((row) => !isPendingCorrectionStatus(row.status)).length,
      lastActivityAt: Math.max(...options.map((row) => row.decidedAt ?? row.arrivedAt)),
    });
  }
  groups.sort((a, b) => b.lastActivityAt - a.lastActivityAt
    || a.reading.at - b.reading.at || a.reading.id.localeCompare(b.reading.id, "en", { numeric: true }));
  const scopedCorrections = corrections.filter((row) => row.objectId === object.id);
  const statusCount = (status: CorrectionStatus) =>
    scopedCorrections.filter((row) => normalizeCorrectionStatus(row.status) === status).length;
  return {
    groups,
    counts: {
      readings: groups.length,
      corrections: scopedCorrections.length,
      pending: statusCount("pending"),
      approved: statusCount("approved"),
      rejected: statusCount("rejected"),
      superseded: statusCount("superseded"),
    },
  };
}

/** Alias for {@link correctionRegister}. */
export const correctionGroups = correctionRegister;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export const correctionStatusLabels: Record<CorrectionStatus, string> = {
  pending: "Awaiting verification",
  approved: "Adopted",
  rejected: "Rejected",
  superseded: "Superseded",
};

/** Human label for any status token, including reference-style synonyms. */
export function correctionStatusLabel(status: unknown): string {
  const canonical = normalizeCorrectionStatus(status);
  return correctionStatusLabels[canonical as CorrectionStatus] ?? (typeof status === "string" && status.trim() ? status : "Awaiting verification");
}

/** Plain-text summary of one adjudication group (for the custody share workflow). */
export function correctionGroupText(group: ReadingCorrectionGroup): string {
  const date = (at: number) => new Date(at).toISOString().replace("T", " ").slice(0, 16) + " UTC";
  const lines = [
    `${group.reading.id} · ${group.reading.location} · ${date(group.reading.at)}`,
    `Original hand copy: ${group.reading.celsius} °C · ${group.reading.humidity}% RH`,
    group.adopted
      ? `Effective reading: ${group.effective.celsius} °C · ${group.effective.humidity}% RH · adopted ${group.adopted.id}`
      : "Effective reading: original values (no correction approved yet)",
  ];
  for (const option of group.options) {
    const c = option.correction;
    lines.push(`- ${c.id} [${correctionStatusLabel(c.status)}] batch ${c.batch ?? "—"} arrived ${date(c.arrivedAt)}: `
      + `${c.celsius} °C · ${c.humidity}% RH`
      + (c.location ? ` · slip location “${c.location}” (sampling stays ${group.reading.location})` : ""));
  }
  return lines.join("\n");
}
