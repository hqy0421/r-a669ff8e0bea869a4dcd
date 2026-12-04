import { useMemo, useState } from "react";
import { Text, View } from "react-native";
import type { ObjectRecord } from "../assessment/evidence.ts";
import { excursions } from "../climate/conditions.ts";
import {
  correctionRegister,
  correctionStatusLabel,
} from "../climate/corrections.ts";
import type { ReadingCorrection, ReadingCorrectionGroup } from "../climate/corrections.ts";
import type { Command, Session, Workbook } from "../journal/workbook.ts";
import { JourneyView } from "./JourneyView.tsx";
import { Action, Entry, Panel, errorText, parseTime, timeLabel, ui } from "./design.tsx";

/**
 * Receiving-desk adjudication screen for hand-copied temperature/humidity
 * corrections.
 *
 * The original reading is always shown first and kept untouched. Every
 * correction batch for the same sampling is shown in arrival order as a
 * competing slip; pending slips are never treated as effective merely because
 * they arrived later. Approve / Reject go through the same serialized session
 * as every other workbook command, and the journey view below resolves the
 * identical effective readings.
 */
export function Corrections({ object, book, session }: {
  object: ObjectRecord;
  book: Workbook;
  session: Session;
}) {
  const corrections = book.corrections ?? [];
  const register = useMemo(
    () => correctionRegister(object, book.readings, corrections),
    [object, book.readings, corrections],
  );
  const objectReadings = useMemo(
    () => book.readings.filter((item) => item.objectId === object.id).sort((a, b) => b.at - a.at),
    [book.readings, object.id],
  );

  const [reviewer, setReviewer] = useState("");
  const [decisionNote, setDecisionNote] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [targetId, setTargetId] = useState("");
  const [celsius, setCelsius] = useState("");
  const [humidity, setHumidity] = useState("");
  const [slipLocation, setSlipLocation] = useState("");
  const [batch, setBatch] = useState("");
  const [corrector, setCorrector] = useState("");
  const [arrivalTime, setArrivalTime] = useState("");
  const [note, setNote] = useState("");

  const targetReading = objectReadings.find((item) => item.id === targetId)
    ?? register.groups[0]?.reading
    ?? objectReadings[0];
  const targetIdResolved = targetReading?.id ?? "";

  async function decide(correction: ReadingCorrection, action: "approve" | "reject") {
    if (busyKey) return;
    setError("");
    setNotice("");
    setBusyKey(`${action}:${correction.id}`);
    try {
      const command: Command = {
        kind: action === "approve" ? "correction-approve" : "correction-reject",
        value: {
          objectId: object.id,
          correctionId: correction.id,
          at: Date.now(),
          ...(reviewer.trim() ? { by: reviewer.trim() } : {}),
          ...(decisionNote.trim() ? { reason: decisionNote.trim() } : {}),
        },
      };
      await session.submit(command);
      setNotice(action === "approve"
        ? `${correction.id} adopted: the sampling now resolves to the corrected values, while the original hand copy stays on file.`
        : `${correction.id} rejected: the original reading remains the effective reading.`);
      setDecisionNote("");
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusyKey(null);
    }
  }

  async function receiveBatch() {
    if (busyKey) return;
    if (!targetIdResolved) {
      setError("Choose the original reading this correction refers to.");
      return;
    }
    if (!celsius.trim() || !humidity.trim()) {
      setError("Enter both a corrected temperature and humidity.");
      return;
    }
    setError("");
    setNotice("");
    setBusyKey("intake");
    try {
      const arrivedAt = arrivalTime.trim() ? parseTime(arrivalTime) : Date.now();
      const command: Command = {
        kind: "correction-intake",
        value: {
          objectId: object.id,
          readingId: targetIdResolved,
          celsius: Number(celsius),
          humidity: Number(humidity),
          ...(slipLocation.trim() ? { location: slipLocation.trim() } : {}),
          ...(batch.trim() ? { batch: batch.trim() } : {}),
          ...(corrector.trim() ? { submittedBy: corrector.trim() } : {}),
          arrivedAt,
          ...(note.trim() ? { note: note.trim() } : {}),
        },
      };
      await session.submit(command);
      setCelsius("");
      setHumidity("");
      setSlipLocation("");
      setBatch("");
      setCorrector("");
      setArrivalTime("");
      setNote("");
      setNotice("A correction batch was received and placed in the adjudication queue. It stays ineffective until a reviewer approves it.");
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <View style={ui.stack}>
      <Text style={ui.title}>Hand-copied reading corrections</Text>

      <Panel title="Receiving desk">
        <Text style={ui.body}>
          The original hand-copied reading is preserved and never overwritten. Each correction is kept as a
          separate batch record. When two corrections for one sampling arrive in different batches while both
          are unverified, both stay queryable — the later arrival never becomes effective on its own. Only an
          explicit approval adopts a correction; the sampling’s location, time and object stay the original ones.
        </Text>
        <Entry label="Reviewer name (recorded on each decision)" value={reviewer} onChange={setReviewer} />
        <Entry label="Decision note (optional, appended to the reviewed slip)" value={decisionNote}
          onChange={setDecisionNote} multiline />
        <Text style={ui.muted}>
          {register.counts.pending} awaiting verification · {register.counts.approved} adopted ·
          {" "}{register.counts.rejected} rejected · {register.counts.superseded} superseded
        </Text>
        {notice ? <Text style={ui.body} accessibilityLiveRegion="polite">{notice}</Text> : null}
        {error ? <Text style={ui.error} accessibilityRole="alert">{error}</Text> : null}
      </Panel>

      <Panel title="Receive a correction batch">
        <Text style={ui.muted}>Pick the original sampling the hand-corrected slip refers to:</Text>
        <View style={ui.row}>
          {objectReadings.map((item) => (
            <Action key={item.id}
              text={`${item.location} · ${timeLabel(item.at)} · ${item.id}`}
              selected={targetIdResolved === item.id}
              onPress={() => setTargetId(item.id)} />
          ))}
          {objectReadings.length === 0 && <Text style={ui.muted}>Record a reading in Conditions first.</Text>}
        </View>
        <View style={ui.row}>
          <View style={{ flex: 1, minWidth: 140 }}>
            <Entry label="Corrected temperature (°C)" value={celsius} onChange={setCelsius} decimal />
          </View>
          <View style={{ flex: 1, minWidth: 140 }}>
            <Entry label="Corrected humidity (% RH)" value={humidity} onChange={setHumidity} decimal />
          </View>
        </View>
        <Entry label="Location written on the correction slip (provenance only)" value={slipLocation}
          onChange={setSlipLocation} />
        <View style={ui.row}>
          <View style={{ flex: 1, minWidth: 160 }}>
            <Entry label="Return batch / logger reference" value={batch} onChange={setBatch} />
          </View>
          <View style={{ flex: 1, minWidth: 160 }}>
            <Entry label="Corrector / source" value={corrector} onChange={setCorrector} />
          </View>
        </View>
        <Entry label="Batch arrival UTC time (YYYY-MM-DD HH:mm, optional)" value={arrivalTime}
          onChange={setArrivalTime} />
        <Entry label="Correction note (optional)" value={note} onChange={setNote} multiline />
        <Action text="Receive correction into the queue" onPress={() => void receiveBatch()}
          disabled={busyKey !== null} primary />
      </Panel>

      {register.groups.length === 0 && (
        <Panel title="Adjudication queue">
          <Text style={ui.body}>
            No correction batches have arrived for {object.title} yet. Received corrections appear here as
            competing slips with the original reading alongside.
          </Text>
        </Panel>
      )}

      {register.groups.map((group) => (
        <CorrectionGroupCard key={group.reading.id} object={object} group={group}
          busyKey={busyKey} onDecide={(correction, action) => void decide(correction, action)} />
      ))}

      <Text style={ui.label}>Journey conditions · shared effective reading</Text>
      <Text style={ui.muted}>
        The journey below, the Transfer window and the Environment list all resolve this sampling through the
        same adopted correction; every view can still show the retained original values.
      </Text>
      <JourneyView object={object} book={book} />
    </View>
  );
}

function deltaLabel(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return `${rounded > 0 ? "+" : ""}${rounded}`;
}

function CorrectionGroupCard({ object, group, busyKey, onDecide }: {
  object: ObjectRecord;
  group: ReadingCorrectionGroup;
  busyKey: string | null;
  onDecide: (correction: ReadingCorrection, action: "approve" | "reject") => void;
}) {
  const { reading } = group;
  const originalFlags = excursions(object.material, reading);
  return (
    <Panel title={`Sampling ${reading.id} · ${reading.location}`}>
      <View style={ui.standout}>
        <Text style={[ui.body, ui.bold]}>Original hand copy — retained, never overwritten</Text>
        <Text style={ui.body}>{reading.celsius} °C · {reading.humidity}% RH</Text>
        <Text style={ui.muted}>{timeLabel(reading.at)} · place “{reading.location}” · object {reading.objectId}</Text>
        <Text style={ui.muted}>
          {originalFlags.length ? `Original material limits: ${originalFlags.join(", ")}` : "Original values within material limits"}
        </Text>
      </View>

      {group.adopted ? (
        <View style={ui.standout}>
          <Text style={[ui.body, ui.bold]}>Effective reading after approval · adopted {group.adopted.id}</Text>
          <Text style={ui.body}>{group.effective.celsius} °C · {group.effective.humidity}% RH</Text>
          <Text style={ui.muted}>
            Identity unchanged from the original: {group.effective.id} · {timeLabel(group.effective.at)} ·
            {" "}place “{group.effective.location}” · object {group.effective.objectId}
            {group.adopted.decidedBy ? ` · approved by ${group.adopted.decidedBy}` : ""}
          </Text>
        </View>
      ) : (
        <View style={ui.standout}>
          <Text style={[ui.body, ui.bold]}>Effective reading: original values</Text>
          <Text style={ui.body}>{reading.celsius} °C · {reading.humidity}% RH</Text>
          <Text style={ui.muted}>
            No correction approved yet{group.pendingCount > 0
              ? ` · ${group.pendingCount} competing correction${group.pendingCount > 1 ? "s" : ""} awaiting verification; arrival order does not adopt any of them`
              : ""}.
          </Text>
        </View>
      )}

      <Text style={ui.label}>Competing correction slips · arrival order ({group.options.length})</Text>
      <View style={ui.row}>
        {group.options.map((option) => {
          const correction = option.correction;
          const slipLocationDiffers = Boolean(correction.location && correction.location.trim() !== reading.location);
          const busy = busyKey === `approve:${correction.id}` || busyKey === `reject:${correction.id}`;
          return (
            <View key={correction.id}
              style={[correction.status === "pending" ? ui.warn : ui.standout, { flex: 1, minWidth: 270 }]}>
            <View style={ui.row}>
              <Text style={[ui.body, ui.bold]}>{correction.id}</Text>
              <Text style={[ui.muted, ui.bold]}>{correctionStatusLabel(correction.status)}</Text>
              {option.isEffective && <Text style={[ui.muted, ui.bold]}>· currently effective</Text>}
            </View>
            <Text style={ui.body}>
              Proposed {correction.celsius} °C · {correction.humidity}% RH
              <Text style={ui.muted}>
                {"  "}
                (Δ {deltaLabel(option.deltaCelsius)} °C / {deltaLabel(option.deltaHumidity)} %RH vs original)
              </Text>
            </Text>
            <Text style={ui.muted}>
              Arrived {timeLabel(correction.arrivedAt)}
              {correction.batch ? ` · batch ${correction.batch}` : ""}
            </Text>
            {correction.submittedBy ? <Text style={ui.muted}>Corrector / source: {correction.submittedBy}</Text> : null}
            {correction.location ? (
              <Text style={ui.muted}>
                Location on slip: “{correction.location}”
                {slipLocationDiffers
                  ? ` — slip provenance only; the sampling stays at “${reading.location}”`
                  : " — matches the original sampling place"}
              </Text>
            ) : null}
            {correction.at !== undefined ? (
              <Text style={ui.muted}>Time written on slip: {timeLabel(correction.at)} (provenance only)</Text>
            ) : null}
            {correction.note ? <Text style={ui.body}>{correction.note}</Text> : null}
            {correction.decidedAt ? (
              <Text style={ui.muted}>
                Decision {timeLabel(correction.decidedAt)}
                {correction.decidedBy ? ` by ${correction.decidedBy}` : ""}
                {correction.status === "superseded" && correction.supersededAt
                  ? ` · superseded ${timeLabel(correction.supersededAt)}`
                  : ""}
              </Text>
            ) : null}
            {correction.status === "pending" ? (
              <View style={ui.row}>
                <Action text="Approve and adopt" primary disabled={busyKey !== null}
                  onPress={() => onDecide(correction, "approve")} />
                <Action text="Reject correction" disabled={busyKey !== null}
                  onPress={() => onDecide(correction, "reject")} />
                {busy ? <Text style={ui.muted}>Recording decision…</Text> : null}
              </View>
            ) : null}
            </View>
          );
        })}
      </View>
    </Panel>
  );
}
