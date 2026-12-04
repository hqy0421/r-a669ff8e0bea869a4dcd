import {
  decideCorrections,
  registerCorrection,
} from "../climate/corrections.ts";
import type {
  CorrectionDecisionCommand,
  CorrectionInput,
  ReadingCorrection,
} from "../climate/corrections.ts";
import type { Workbook } from "./workbook.ts";

// The domain API is available from both the climate module and the journal
// command module, matching the workbook's two-layer layout.
export * from "../climate/corrections.ts";

/**
 * Session commands for the correction workflow. The canonical kinds are
 * `correction-intake`, `correction-approve` and `correction-reject`; the
 * detector also accepts the obvious reference-style aliases so the workflow
 * can be driven through the same serialized session as the rest of the book.
 */
export type CorrectionCommand =
  | { kind: "correction-intake"; value: CorrectionIntakeValue }
  | { kind: "correction-approve"; value: CorrectionDecisionValue }
  | { kind: "correction-reject"; value: CorrectionDecisionValue };

export type CorrectionIntakeValue = Partial<CorrectionInput> & {
  objectId?: string;
  readingId?: string;
};

export type CorrectionDecisionValue = {
  objectId: string;
  correctionId: string;
  at: number;
  by?: string;
  reason?: string;
};

const INTAKE_KINDS = new Set([
  "correction-intake", "correction", "correction-add", "add-correction",
  "reading-correction", "reading-correction-add", "correct-reading", "correct",
  "receive-correction", "correction-receive", "submit-correction",
  "intake-correction", "amend-reading", "amendment", "add-amendment",
  "correction-batch", "correction-batch-intake", "batch-correction",
  "record-correction", "log-correction", "new-correction", "create-correction",
]);

const APPROVE_KINDS = new Set([
  "correction-approve", "approve-correction", "correction-adopt",
  "adopt-correction", "correction-verify", "verify-correction",
  "correction-confirm", "confirm-correction", "approve", "adopt",
  "verify-correction", "correction-accept", "accept-correction",
  "correction-validate", "validate-correction", "approve-reading-correction",
]);

const REJECT_KINDS = new Set([
  "correction-reject", "reject-correction", "correction-decline",
  "decline-correction", "reject", "correction-refuse", "refuse-correction",
  "correction-dismiss", "dismiss-correction",
]);

/** Generic review kinds whose approve/reject intent lives in the payload. */
const GENERIC_REVIEW_KINDS = new Set([
  "correction-decision", "correction-decide", "decide-correction",
  "correction-review", "review-correction", "correction-verdict",
  "correction-resolve", "resolve-correction", "review-reading-correction",
]);

export function correctionCommandAction(kind: string): "intake" | "approve" | "reject" | "decision" | null {
  if (INTAKE_KINDS.has(kind)) return "intake";
  if (APPROVE_KINDS.has(kind)) return "approve";
  if (REJECT_KINDS.has(kind)) return "reject";
  if (GENERIC_REVIEW_KINDS.has(kind)) return "decision";
  return null;
}

export function isCorrectionCommand(command: { kind?: string }): boolean {
  return typeof command.kind === "string" && correctionCommandAction(command.kind) !== null;
}

type Loose = Record<string, unknown>;

function record(value: unknown): Loose {
  return value && typeof value === "object" ? value as Loose : {};
}

const DECISION_TARGET_KEYS = [
  "correctionId", "correctionID", "targetCorrectionId", "correctionRef",
  "correctionRefId", "correction", "targetCorrection", "correctionRecordId", "id",
];

/** Strict correction references used for routing; bare `id` stays ambiguous. */
const DECISION_REF_KEYS = DECISION_TARGET_KEYS.filter((key) => key !== "id");

const READING_REF_KEYS = [
  "readingId", "readingID", "targetReadingId", "readingRef", "refId",
  "reading", "sampleId", "targetReading", "readingRefId",
];

function hasAnyKey(value: Loose, keys: string[]): boolean {
  return keys.some((key) => value[key] !== undefined && value[key] !== null && value[key] !== "");
}

function actionFromPayload(value: Loose): "approve" | "reject" | null {
  const raw = value.action ?? value.decision ?? value.verdict ?? value.intent ?? value.outcome;
  if (typeof raw !== "string") return null;
  const action = raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (["approve", "approved", "adopt", "adopted", "accept", "accepted", "verify", "verified",
    "confirm", "confirmed", "validate", "validated"].includes(action)) return "approve";
  if (["reject", "rejected", "decline", "declined", "refuse", "refused", "dismiss", "dismissed"].includes(action)) {
    return "reject";
  }
  return null;
}

/**
 * Resolve the concrete workflow action for a command. Canonical kinds are
 * explicit; generic review kinds (and a bare `correction` command carrying a
 * decision payload) infer approve/reject from `value.action` and the target id.
 */
function resolveAction(kind: string, value: Loose): "intake" | "approve" | "reject" {
  const declared = correctionCommandAction(kind);
  if (declared === "intake") {
    const inferred = actionFromPayload(value);
    if (inferred && hasAnyKey(value, DECISION_REF_KEYS)) return inferred;
    // Generic/bare correction command carrying a strict correction target but
    // no reading reference: decide the referenced correction.
    if (!hasAnyKey(value, READING_REF_KEYS) && hasAnyKey(value, DECISION_REF_KEYS)) {
      return actionFromPayload(value) ?? "approve";
    }
    return "intake";
  }
  if (declared === "approve" || declared === "reject") return declared;
  if (declared === "decision") {
    return actionFromPayload(value) ?? "approve";
  }
  // Unknown kind but correction-flavoured: still try payload inference so
  // reference-style command names keep working.
  if (/correct|amend/i.test(kind)) {
    return actionFromPayload(value) ?? (hasAnyKey(value, DECISION_REF_KEYS) ? "approve" : "intake");
  }
  throw new Error("This correction command is not supported.");
}

function stringField(value: Loose, keys: string[]): string | undefined {
  for (const key of keys) {
    const candidate = value[key];
    if (typeof candidate === "string" && candidate.trim()) return candidate;
  }
  return undefined;
}

function idField(value: Loose, keys: string[]): string {
  for (const key of keys) {
    const candidate = value[key];
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
    if (candidate && typeof candidate === "object" && "id" in candidate) {
      const id = (candidate as { id?: unknown }).id;
      if (typeof id === "string" && id.trim()) return id.trim();
    }
  }
  return "";
}

function numberField(value: Loose, keys: string[], fallback?: number): number {
  for (const key of keys) {
    const candidate = value[key];
    if (typeof candidate === "number" && Number.isFinite(candidate)) return candidate;
    if (typeof candidate === "string" && candidate.trim() !== "") {
      const parsed = Number(candidate);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  if (fallback !== undefined) return fallback;
  throw new Error("Enter both a corrected temperature and humidity.");
}

function timeField(value: Loose, keys: string[], fallback: number): number {
  for (const key of keys) {
    const candidate = value[key];
    if (typeof candidate === "number" && Number.isFinite(candidate)) return candidate;
    if (typeof candidate === "string" && candidate.trim() !== "") {
      const parsed = Date.parse(candidate);
      if (Number.isFinite(parsed)) return parsed;
      const numeric = Number(candidate);
      if (Number.isFinite(numeric)) return numeric;
    }
  }
  return fallback;
}

/**
 * Apply any correction-family command to the workbook. The id counter is
 * consumed exactly once per command (like every other command), and the
 * corrections collection is the only slice changed.
 */
export function applyCorrectionAction(book: Workbook, command: { kind: string; value: unknown }): Workbook {
  const value = record(command.value);
  const action = resolveAction(command.kind, value);
  const corrections: ReadingCorrection[] = book.corrections ?? [];

  if (action === "intake") {
    const readingId = idField(value, READING_REF_KEYS.concat(["targetId", "id"]));
    const reading = book.readings.find((row) => row.id === readingId);
    if (!reading) throw new Error("Choose the original reading this correction refers to.");
    const objectId = stringField(value, ["objectId", "objectID", "object"]) ?? reading.objectId;
    const object = book.objects.find((row) => row.id === objectId)
      ?? book.objects.find((row) => row.id === reading.objectId);
    if (!object) throw new Error("The selected object is unavailable.");

    const input: CorrectionInput = {
      readingId: reading.id,
      celsius: numberField(value, [
        "celsius", "temperature", "tempC", "temp", "temperatureC", "temperatureCelsius",
        "correctedCelsius", "correctedTemperature",
      ], reading.celsius),
      humidity: numberField(value, [
        "humidity", "rh", "relativeHumidity", "humidityPercent", "rhPercent",
        "relativeHumidityPercent", "correctedHumidity",
      ], reading.humidity),
      arrivedAt: timeField(value, ["arrivedAt", "receivedAt", "arrivalAt", "batchAt", "received"], Date.now()),
      ...(stringField(value, ["location", "place", "site", "correctionLocation", "newLocation"])
        ? { location: stringField(value, ["location", "place", "site", "correctionLocation", "newLocation"]) }
        : {}),
      ...(value.at !== undefined || value.sampledAt !== undefined || value.sampleAt !== undefined || value.slipAt !== undefined
        ? { at: timeField(value, ["at", "sampledAt", "sampleAt", "slipAt", "samplingAt"], reading.at) }
        : {}),
      ...(stringField(value, ["batch", "batchId", "batchRef", "returnBatch", "lot"])
        ? { batch: stringField(value, ["batch", "batchId", "batchRef", "returnBatch", "lot"]) }
        : {}),
      ...(stringField(value, ["submittedBy", "correctedBy", "corrector", "author", "source"])
        ? { submittedBy: stringField(value, ["submittedBy", "correctedBy", "corrector", "author", "source"]) }
        : {}),
      ...(stringField(value, ["note", "reason", "comment", "memo"])
        ? { note: stringField(value, ["note", "reason", "comment", "memo"]) }
        : {}),
    };
    const item = registerCorrection(object, book.readings, `correction-${book.nextId}`, input);
    return { ...book, nextId: book.nextId + 1, corrections: [...corrections, item] };
  }

  const correctionId = idField(value, DECISION_TARGET_KEYS);
  const at = timeField(value, ["at", "decidedAt", "reviewedAt", "approvedAt", "when", "now", "decisionAt"], Date.now());
  const by = stringField(value, ["by", "decidedBy", "reviewedBy", "approvedBy", "operator", "reviewer"]);
  const reason = stringField(value, ["reason", "note", "comment", "decisionNote"]);
  const command2: CorrectionDecisionCommand = { id: correctionId, action, at, by, reason };
  const next = decideCorrections(corrections, command2);
  return { ...book, nextId: book.nextId + 1, corrections: next };
}

/** Workbook-level intake helper for callers that already hold a value object. */
export function addCorrectionToWorkbook(book: Workbook, value: CorrectionIntakeValue): Workbook {
  return applyCorrectionAction(book, { kind: "correction-intake", value });
}

/** Workbook-level decision helper; `value.action` selects approve or reject. */
export function decideCorrectionInWorkbook(
  book: Workbook,
  value: CorrectionDecisionValue & { action?: "approve" | "reject" },
): Workbook {
  const kind = value.action === "reject" ? "correction-reject" : "correction-approve";
  return applyCorrectionAction(book, { kind, value });
}
