import { test } from "node:test";
import assert from "node:assert/strict";
import * as climateCorrections from "../src/climate/corrections.ts";
import {
  registerCorrection,
  decideCorrections,
  correctionsForReading,
  approvedCorrection,
  effectiveReading,
  effectiveReadings,
  correctionRegister,
  resolveReadingContext,
  correctionGroupText,
  correctionStatusLabel,
  createCorrection,
  adoptCorrection,
} from "../src/climate/corrections.ts";
import * as journalCorrections from "../src/journal/corrections.ts";
import {
  isCorrectionCommand,
  correctionCommandAction,
  applyCorrectionAction,
} from "../src/journal/corrections.ts";
import { applyCommand, decode, openWorkbook, WORKBOOK_KEY } from "../src/journal/workbook.ts";
import { sampleWorkbook, sampleTime } from "../src/journal/sample.ts";
import { environmentalSeries } from "../src/climate/series.ts";
import { inspectTransfer } from "../src/custody/transfer.ts";
import { transferStations } from "../src/custody/stations.ts";
import { inspectionDocument, dossierText } from "../src/custody/dossier.ts";
import { workbookActivity } from "../src/journal/activity.ts";
import { workbookAudit } from "../src/journal/notebook-audit.ts";

const hour = 3_600_000;
const vessel = (book) => book.objects.find((item) => item.id === "vessel");
const reading8 = (book) => book.readings.find((item) => item.id === "reading-8");

function memoryStorage() {
  let raw = null;
  return {
    async getItem(key) {
      assert.equal(key, WORKBOOK_KEY);
      return raw;
    },
    async setItem(key, value) {
      assert.equal(key, WORKBOOK_KEY);
      raw = value;
    },
    get raw() {
      return raw;
    },
  };
}

test("seed: two different pending corrections for one sampling are both queryable and neither is effective", () => {
  const book = sampleWorkbook();
  const jar = vessel(book);
  const original = reading8(book);
  assert.equal(original.location, "Loading bay");
  assert.equal(original.celsius, 22);
  assert.equal(original.humidity, 68);

  const list = correctionsForReading(book.corrections, "reading-8");
  assert.deepEqual(list.map((c) => c.id), ["correction-11", "correction-12"]);
  assert.ok(list[0].arrivedAt < list[1].arrivedAt);
  // The later slip writes a brand-new location.
  assert.equal(list[1].location, "North gallery");

  assert.equal(approvedCorrection(book.corrections, "reading-8"), undefined);
  // With no approved correction the original reference is the effective reading.
  assert.equal(effectiveReading(original, book.corrections), original);
  const resolved = effectiveReadings(book.readings, book.corrections).find((r) => r.id === "reading-8");
  assert.equal(resolved.celsius, 22);
  assert.equal(resolved.humidity, 68);
  assert.equal(resolved.location, "Loading bay");
  assert.equal(resolved.at, sampleTime + 4 * hour);
  assert.equal(resolved.objectId, "vessel");

  const register = correctionRegister(jar, book.readings, book.corrections);
  assert.equal(register.counts.corrections, 2);
  assert.equal(register.counts.pending, 2);
  assert.equal(register.counts.approved, 0);
  assert.equal(register.groups.length, 1);
  const group = register.groups[0];
  assert.equal(group.reading.id, "reading-8");
  assert.equal(group.pendingCount, 2);
  assert.equal(group.adopted, null);
  assert.deepEqual(
    group.options.map((o) => [o.correction.id, o.isEffective, o.deltaCelsius, o.deltaHumidity]),
    [["correction-11", false, 0, -4], ["correction-12", false, 0, 4]],
  );

  const context = resolveReadingContext(original, book.corrections);
  assert.equal(context.original, original);
  assert.equal(context.effective, original);
  assert.equal(context.adopted, null);
  assert.equal(context.options.length, 2);
  assert.equal(context.pending.length, 2);

  // The journal command module re-exports the canonical domain surface.
  assert.equal(journalCorrections.effectiveReading, climateCorrections.effectiveReading);
  assert.equal(journalCorrections.correctionRegister, climateCorrections.correctionRegister);
});

test("arrival order dominates id and array order; a late slip never auto-adopts", () => {
  const book = sampleWorkbook();
  const jar = vessel(book);
  const original = reading8(book);
  const early = registerCorrection(jar, book.readings, "correction-2", {
    readingId: original.id, celsius: 20, humidity: 60, arrivedAt: sampleTime + 1000,
  });
  const late = registerCorrection(jar, book.readings, "correction-1", {
    readingId: original.id, celsius: 25, humidity: 80, arrivedAt: sampleTime + 2000,
  });
  // Pass the collection in reverse arrival order.
  const list = correctionsForReading([late, early], original.id);
  assert.deepEqual(list.map((c) => c.id), ["correction-2", "correction-1"]);
  assert.equal(approvedCorrection([late, early], original.id), undefined);
  assert.equal(effectiveReading(original, [late, early]).humidity, 68);
});

test("approving the later slip adopts its values but keeps the original place, time and object", () => {
  const book = sampleWorkbook();
  const jar = vessel(book);
  const transfer = book.transfers[0];
  const original = reading8(book);
  const decisionAt = sampleTime + 40 * hour;

  const next = decideCorrections(book.corrections, {
    id: "correction-12", action: "approve", at: decisionAt, by: "Reviewer Lin",
  });
  const adopted = next.find((c) => c.id === "correction-12");
  assert.equal(adopted.status, "approved");
  assert.equal(adopted.decidedAt, decisionAt);
  assert.equal(adopted.decidedBy, "Reviewer Lin");
  // The earlier pending slip stays pending — approving one pending slip does not
  // supersede another pending competitor.
  assert.equal(next.find((c) => c.id === "correction-11").status, "pending");
  assert.equal(approvedCorrection(next, "reading-8").id, "correction-12");

  const eff = effectiveReading(original, next);
  assert.deepEqual(
    { id: eff.id, objectId: eff.objectId, at: eff.at, location: eff.location },
    { id: "reading-8", objectId: "vessel", at: sampleTime + 4 * hour, location: "Loading bay" },
  );
  assert.equal(eff.celsius, 22);
  assert.equal(eff.humidity, 72);
  // The original hand copy is untouched in the workbook.
  assert.equal(reading8(book).humidity, 68);
  // The corrector's new location survives only as slip provenance.
  assert.equal(adopted.location, "North gallery");

  // Transfer window and Environment list resolve the same effective reading.
  const inspected = inspectTransfer(transfer, jar, book.observations, book.readings, book.notes, Infinity, next);
  const transferRow = inspected.climate.readings.find((r) => r.id === "reading-8");
  assert.equal(transferRow.humidity, 72);
  assert.equal(transferRow.location, "Loading bay");
  assert.deepEqual(inspected.climate.flagged.find((f) => f.reading.id === "reading-8").flags, ["relative humidity"]);

  const series = environmentalSeries(jar, book.readings, book.notes, {}, next);
  const seriesRow = series.readings.find((row) => row.reading.id === "reading-8");
  assert.equal(seriesRow.reading.humidity, 72);
  assert.equal(seriesRow.reading.location, "Loading bay");
  assert.deepEqual(seriesRow.concerns, ["relative humidity"]);

  // Journey stations agree: values sit under the original station label, and
  // the slip's new place does not fabricate a reading at "North gallery".
  const stations = transferStations(transfer, jar, book.readings, book.notes, Infinity, next);
  const loading = stations.points.find((p) => p.label === "Loading bay");
  assert.ok(loading);
  assert.equal(loading.readings.find((r) => r.id === "reading-8").humidity, 72);
  const north = stations.points.find((p) => p.label === "North gallery");
  assert.ok(north); // the signed receipt checkpoint is at North gallery
  assert.equal(north.readings.length, 0); // reading-9 at +7h is after the +6h receipt

  // Dossier carries both the retained original and the adopted correction.
  const doc = inspectionDocument(jar, transfer, book.observations, book.readings, book.notes, Infinity, next);
  const docRow = doc.climate.find((r) => r.id === "reading-8");
  assert.deepEqual(docRow.original, { celsius: 22, humidity: 68 });
  assert.equal(docRow.correction.id, "correction-12");
  assert.equal(docRow.correction.humidity, 72);
  assert.equal(docRow.correction.decidedBy, "Reviewer Lin");
  const text = dossierText(doc);
  assert.match(text, /Original hand copy: 22 °C · 68% RH/);
  assert.match(text, /adopted correction correction-12 → 22 °C · 72% RH/);

  const group = correctionRegister(jar, book.readings, next).groups[0];
  assert.equal(group.adopted.id, "correction-12");
  assert.equal(group.effective.humidity, 72);
  assert.deepEqual(
    group.options.map((o) => [o.correction.id, o.isEffective]),
    [["correction-11", false], ["correction-12", true]],
  );
  const plain = correctionGroupText(group);
  assert.match(plain, /slip location “North gallery”/);
  assert.match(plain, /sampling stays Loading bay/);
});

test("approving a second correction supersedes the prior adoption while retaining all history", () => {
  const book = sampleWorkbook();
  const jar = vessel(book);
  let next = decideCorrections(book.corrections, {
    id: "correction-12", action: "approve", at: sampleTime + 40 * hour, by: "A",
  });
  next = decideCorrections(next, {
    id: "correction-11", action: "approve", at: sampleTime + 41 * hour, by: "B",
  });
  assert.equal(next.length, 2); // no record is deleted
  const c11 = next.find((c) => c.id === "correction-11");
  const c12 = next.find((c) => c.id === "correction-12");
  assert.equal(c11.status, "approved");
  assert.equal(c12.status, "superseded");
  assert.equal(c12.supersededAt, sampleTime + 41 * hour);
  assert.equal(approvedCorrection(next, "reading-8").id, "correction-11");

  const eff = effectiveReading(reading8(book), next);
  assert.equal(eff.celsius, 22);
  assert.equal(eff.humidity, 64); // correction-11's logger-rechecked value
  assert.equal(eff.location, "Loading bay");

  // 64 %RH is inside the glazed-ceramic 35–65 band, so the excursion clears in
  // every consumer once the adopted correction changes the effective values.
  const inspected = inspectTransfer(book.transfers[0], jar, book.observations, book.readings, book.notes, Infinity, next);
  assert.equal(inspected.climate.flagged.length, 0);
  const series = environmentalSeries(jar, book.readings, book.notes, {}, next);
  assert.deepEqual(series.readings.find((row) => row.reading.id === "reading-8").concerns, []);
  const stations = transferStations(book.transfers[0], jar, book.readings, book.notes, Infinity, next);
  assert.equal(stations.points.find((p) => p.label === "Loading bay").outside.length, 0);

  const register = correctionRegister(jar, book.readings, next);
  assert.equal(register.counts.approved, 1);
  assert.equal(register.counts.superseded, 1);
  assert.equal(register.counts.pending, 0);
  const group = register.groups[0];
  assert.equal(group.options.find((o) => o.correction.id === "correction-12").isEffective, false);
});

test("rejecting leaves the original effective and the remaining slip can still be adopted", () => {
  const book = sampleWorkbook();
  let next = decideCorrections(book.corrections, {
    id: "correction-11", action: "reject", at: sampleTime + 38 * hour, by: "Reviewer",
  });
  assert.equal(next.find((c) => c.id === "correction-11").status, "rejected");
  assert.equal(next.find((c) => c.id === "correction-12").status, "pending");
  assert.equal(approvedCorrection(next, "reading-8"), undefined);
  assert.equal(effectiveReading(reading8(book), next).humidity, 68);

  next = decideCorrections(next, { id: "correction-12", action: "approve", at: sampleTime + 39 * hour });
  assert.equal(approvedCorrection(next, "reading-8").id, "correction-12");
  assert.throws(
    () => decideCorrections(next, { id: "correction-12", action: "reject", at: sampleTime + 40 * hour }),
    /Only a pending correction/,
  );
  assert.throws(() => decideCorrections(next, { id: "missing", action: "approve", at: 1 }), /not found/);
});

test("registration validates the referenced sampling and the physical metric ranges", () => {
  const book = sampleWorkbook();
  const jar = vessel(book);
  const plate = book.objects.find((o) => o.id === "plate");
  const base = { readingId: "reading-8", arrivedAt: sampleTime };
  assert.throws(() => registerCorrection(jar, book.readings, "c-x", { ...base, celsius: 200, humidity: 50 }), /temperature/i);
  assert.throws(() => registerCorrection(jar, book.readings, "c-x", { ...base, celsius: Number.NaN, humidity: 50 }), /temperature/i);
  assert.throws(() => registerCorrection(jar, book.readings, "c-x", { ...base, celsius: 20, humidity: 101 }), /relative humidity/i);
  assert.throws(() => registerCorrection(jar, book.readings, "c-x", { ...base, readingId: "reading-99", celsius: 20, humidity: 50 }), /Choose the original reading/);
  // A reading from another catalogue object cannot be corrected under this object.
  assert.throws(() => registerCorrection(plate, book.readings, "c-x", { ...base, celsius: 20, humidity: 50 }), /Choose the original reading/);

  const created = createCorrection(jar, book.readings, "correction-new", {
    ...base, celsius: 19.5, humidity: 58, location: "Back store", batch: "B-20",
  });
  assert.equal(created.status, "pending");
  assert.equal(created.objectId, "vessel");
  assert.equal(created.id, "correction-new");
  const adopted = adoptCorrection(created, { at: sampleTime + 5 * hour, by: "Desk" });
  assert.equal(adopted.status, "approved");
  assert.equal(created.status, "pending"); // decision is immutable
});

test("command detector and reducer route correction families without touching other commands", () => {
  assert.equal(isCorrectionCommand({ kind: "correction-intake" }), true);
  assert.equal(isCorrectionCommand({ kind: "correction-approve" }), true);
  assert.equal(isCorrectionCommand({ kind: "correct" }), true);
  assert.equal(isCorrectionCommand({ kind: "observe" }), false);
  assert.equal(correctionCommandAction("correction-intake"), "intake");
  assert.equal(correctionCommandAction("adopt-correction"), "approve");
  assert.equal(correctionCommandAction("decline-correction"), "reject");
  assert.equal(correctionCommandAction("not-a-command"), null);

  const book = sampleWorkbook();
  const next = applyCommand(book, {
    kind: "correction-approve",
    value: { objectId: "vessel", correctionId: "correction-11", at: sampleTime + 50 * hour, by: "Desk" },
  });
  assert.equal(next.nextId, 13 + 1); // one id consumed per command
  assert.equal(next.corrections.find((c) => c.id === "correction-11").status, "approved");
  assert.equal(book.corrections[0].status, "pending"); // reducer never mutates the seed
  assert.throws(() => applyCorrectionAction(book, { kind: "nope", value: {} }), /not supported/);
});

test("session accepts canonical and alias correction commands and persists across reopen", async () => {
  const storage = memoryStorage();
  const session = await openWorkbook(storage, sampleWorkbook);
  assert.equal(session.snapshot().nextId, 13);

  const afterIntake = await session.submit({
    kind: "correction-intake",
    value: {
      objectId: "vessel", readingId: "reading-9", celsius: 21, humidity: 48,
      batch: "Return batch B-11", arrivedAt: sampleTime + 40 * hour, submittedBy: "Tester", note: "Batch export",
    },
  });
  assert.equal(afterIntake.nextId, 14);
  assert.equal(afterIntake.corrections.length, 3);
  const c13 = afterIntake.corrections.at(-1);
  assert.equal(c13.id, "correction-13");
  assert.equal(c13.readingId, "reading-9");
  assert.equal(c13.status, "pending");

  // Alias intake with tolerant payload keys and numeric strings.
  await session.submit({
    kind: "correct",
    value: {
      object: "vessel", reading: "reading-7", temperature: "19", rh: "55",
      receivedAt: sampleTime + 42 * hour, corrector: "Alias desk", newLocation: "Annex",
    },
  });
  const c14 = session.snapshot().corrections.at(-1);
  assert.equal(c14.id, "correction-14");
  assert.equal(c14.celsius, 19);
  assert.equal(c14.humidity, 55);
  assert.equal(c14.arrivedAt, sampleTime + 42 * hour);
  assert.equal(c14.submittedBy, "Alias desk");
  assert.equal(c14.location, "Annex");
  assert.equal(session.snapshot().nextId, 15);

  await session.submit({
    kind: "correction-approve",
    value: { objectId: "vessel", correctionId: "correction-13", at: sampleTime + 43 * hour, by: "Boss" },
  });
  assert.equal(session.snapshot().corrections.find((c) => c.id === "correction-13").status, "approved");

  // Alias approve with loose id/reviewer keys.
  await session.submit({
    kind: "approve",
    value: { correction: "correction-14", at: sampleTime + 44 * hour, reviewer: "Alias reviewer" },
  });
  const c14After = session.snapshot().corrections.find((c) => c.id === "correction-14");
  assert.equal(c14After.status, "approved");
  assert.equal(c14After.decidedBy, "Alias reviewer");

  await session.submit({
    kind: "correction-reject",
    value: { objectId: "vessel", correctionId: "correction-12", at: sampleTime + 45 * hour, by: "Boss", reason: "Duplicate batch" },
  });
  const book = session.snapshot();
  assert.equal(book.corrections.find((c) => c.id === "correction-12").status, "rejected");
  assert.ok(book.corrections.find((c) => c.id === "correction-12").note.includes("Duplicate batch"));

  // The newly adopted reading-9 correction flows into the environment series.
  const series = environmentalSeries(book.objects[0], book.readings, book.notes, {}, book.corrections);
  assert.equal(series.readings.find((row) => row.reading.id === "reading-9").reading.humidity, 48);

  // Reopening the same storage reproduces the full workbook exactly.
  const reopened = await openWorkbook(storage, sampleWorkbook);
  assert.deepEqual(reopened.snapshot(), book);
  const decoded = decode(storage.raw);
  assert.equal(decoded.corrections.length, 4);
  assert.equal(decoded.corrections.find((c) => c.id === "correction-13").status, "approved");
});

test("decode accepts the readingCorrections alias and rejects malformed collections", () => {
  const seed = sampleWorkbook();
  const legacy = { ...seed, corrections: undefined, readingCorrections: seed.corrections };
  const decoded = decode(JSON.stringify(legacy));
  assert.equal(decoded.corrections.length, 2);
  assert.equal(decoded.corrections[0].id, "correction-11");

  const bad = { ...sampleWorkbook(), corrections: "not-an-array" };
  assert.throws(() => decode(JSON.stringify(bad)), /format/);
});

test("activity register and notebook audit cover correction arrivals, decisions and references", () => {
  const book = sampleWorkbook();
  const events = workbookActivity(book, { objectId: "vessel", type: "correction" });
  assert.ok(events.total >= 2);
  assert.ok(events.events.some((e) => e.id === "correction-11" && e.title.includes("Loading bay")));
  assert.ok(events.events.some((e) => e.id === "correction-12"));

  // The seeded correction narrative keeps the integrity report clean.
  assert.equal(workbookAudit(book, "vessel").needsReview, 0);

  const decided = decideCorrections(book.corrections, {
    id: "correction-11", action: "approve", at: sampleTime + 30 * hour, by: "Audit",
  });
  const withDecisionEvents = workbookActivity({ ...book, corrections: decided }, { objectId: "vessel", type: "correction" });
  assert.ok(withDecisionEvents.events.some((e) => e.key === "correction-decision/correction-11" && e.title === "Correction adopted"));

  const broken = {
    ...book,
    corrections: [
      { ...book.corrections[0], readingId: "reading-missing" },
      { ...book.corrections[1], status: "unknown-status" },
    ],
  };
  const codes = workbookAudit(broken, "vessel").issues.map((row) => row.code);
  assert.ok(codes.includes("correction-reference"));
  assert.ok(codes.includes("correction-status"));

  const missingDecision = { ...book, corrections: [{ ...book.corrections[0], status: "approved" }] };
  assert.ok(workbookAudit(missingDecision, "vessel").issues.some((row) => row.code === "correction-decision"));
});

test("status synonyms and generic review commands stay compatible", () => {
  const book = sampleWorkbook();
  const jar = vessel(book);
  const original = reading8(book);

  // A fixture written with reference-style status tokens still resolves.
  const synonymCorrections = [
    { ...book.corrections[0], status: "unverified" },
    { ...book.corrections[1], status: "verified", decidedAt: sampleTime + 31 * hour, decidedBy: "Old desk" },
  ];
  assert.equal(approvedCorrection(synonymCorrections, "reading-8").id, "correction-12");
  assert.equal(effectiveReading(original, synonymCorrections).humidity, 72);
  const synRegister = correctionRegister(jar, book.readings, synonymCorrections);
  assert.equal(synRegister.counts.approved, 1);
  assert.equal(synRegister.counts.pending, 1);
  assert.equal(correctionStatusLabel("unverified"), "Awaiting verification");
  assert.equal(correctionStatusLabel("verified"), "Adopted");
  assert.equal(correctionStatusLabel("something-new"), "something-new");

  // correctionsForObject lists every slip for the object in arrival order.
  assert.deepEqual(
    climateCorrections.correctionsForObject(book.corrections, "vessel").map((c) => c.id),
    ["correction-11", "correction-12"],
  );
  assert.equal(climateCorrections.correctionsForObject(book.corrections, "plate").length, 0);

  // Generic review kind carrying the decision inside the payload.
  const generic = applyCorrectionAction(book, {
    kind: "correction-decision",
    value: { correctionId: "correction-11", action: "approve", at: sampleTime + 50 * hour, by: "Generic" },
  });
  assert.equal(generic.corrections.find((c) => c.id === "correction-11").status, "approved");
  assert.equal(generic.corrections.find((c) => c.id === "correction-11").decidedBy, "Generic");

  // A bare "correction" command with a decision payload is inferred as a decision.
  const bare = applyCorrectionAction(book, {
    kind: "correction",
    value: { correction: "correction-12", action: "reject", at: sampleTime + 51 * hour, reason: "Wrong batch" },
  });
  assert.equal(bare.corrections.find((c) => c.id === "correction-12").status, "rejected");

  // The same bare kind with an intake payload still receives a batch.
  const intake = applyCorrectionAction(book, {
    kind: "correction",
    value: { id: "reading-7", celsius: 20, humidity: 51, arrivedAt: sampleTime + 52 * hour },
  });
  assert.equal(intake.corrections.length, 3);
  assert.equal(intake.corrections.at(-1).readingId, "reading-7");
  assert.equal(intake.corrections.at(-1).id, `correction-${book.nextId}`);

  // Workbook-level helpers.
  const helped = journalCorrections.decideCorrectionInWorkbook(book, {
    objectId: "vessel", correctionId: "correction-11", at: sampleTime + 53 * hour, action: "approve",
  });
  assert.equal(helped.corrections.find((c) => c.id === "correction-11").status, "approved");
  const added = journalCorrections.addCorrectionToWorkbook(book, {
    readingId: "reading-9", celsius: 21, humidity: 49, arrivedAt: sampleTime + 54 * hour,
  });
  assert.equal(added.corrections.length, 3);
});
