import { useMemo, useState } from "react";
import { Text, View } from "react-native";
import type { ObjectRecord } from "../assessment/evidence.ts";
import { conditionLimits, excursions } from "../climate/conditions.ts";
import { approvedCorrection } from "../climate/corrections.ts";
import type { Command, Session, Workbook } from "../journal/workbook.ts";
import { Action, Entry, Panel, errorText, parseTime, timeLabel, ui } from "./design.tsx";

export function Conditions({ object, book, session }: { object: ObjectRecord; book: Workbook; session: Session }) {
  const [place, setPlace] = useState("");
  const [celsius, setCelsius] = useState("");
  const [rh, setRh] = useState("");
  const [time, setTime] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const limits = conditionLimits(object.material);

  async function save(kind: "read" | "explain") {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const ref = { objectId: object.id, at: parseTime(time) };
      if (kind === "read" && (!celsius.trim() || !rh.trim())) throw new Error("Enter both a temperature and humidity.");
      const command: Command = kind === "read"
        ? { kind, value: { ...ref, celsius: Number(celsius), humidity: Number(rh), location: place.trim() } }
        : { kind, value: { ...ref, text: note } };
      await session.submit(command);
      if (kind === "read") { setPlace(""); setCelsius(""); setRh(""); }
      else setNote("");
    } catch (failure) {
      setError(errorText(failure));
    } finally {
      setBusy(false);
    }
  }

  const readings = book.readings.filter(item => item.objectId === object.id).sort((a, b) => b.at - a.at);
  const notes = book.notes.filter(item => item.objectId === object.id).sort((a, b) => b.at - a.at);
  const corrections = book.corrections ?? [];
  const adoptedByReading = useMemo(() => {
    const map = new Map<string, NonNullable<ReturnType<typeof approvedCorrection>>>();
    for (const reading of book.readings) {
      const adopted = approvedCorrection(corrections, reading.id);
      if (adopted) map.set(reading.id, adopted);
    }
    return map;
  }, [book.readings, corrections]);
  const pendingCountByReading = useMemo(() => {
    const counts = new Map<string, number>();
    for (const correction of corrections) {
      if (correction.status === "pending") counts.set(correction.readingId, (counts.get(correction.readingId) ?? 0) + 1);
    }
    return counts;
  }, [corrections]);
  return (
    <View style={ui.stack}>
      <Text style={ui.title}>Conditions and explanations</Text>
      <Panel title="Field entry">
        <Entry label="UTC time (YYYY-MM-DD HH:mm, optional)" value={time} onChange={setTime} />
        <Text style={ui.muted}>Material limits · {limits.minC}–{limits.maxC} °C · {limits.minRH}–{limits.maxRH}% RH</Text>
        <Entry label="Reading location" value={place} onChange={setPlace} />
        <Entry label="Temperature (°C)" value={celsius} onChange={setCelsius} decimal />
        <Entry label="Relative humidity (%)" value={rh} onChange={setRh} decimal />
        <Action text="Save reading" onPress={() => void save("read")} disabled={busy} primary />
        <Entry label="Explanation of observed change" value={note} onChange={setNote} multiline />
        <Action text="Save explanation" onPress={() => void save("explain")} disabled={busy} />
        {error ? <Text style={ui.error} accessibilityRole="alert">{error}</Text> : null}
      </Panel>
      <Panel title="Recorded conditions">
        {readings.length === 0 && <Text style={ui.muted}>No readings recorded.</Text>}
        {readings.map(item => {
          const flags = excursions(object.material, item);
          const adopted = adoptedByReading.get(item.id);
          const pending = pendingCountByReading.get(item.id) ?? 0;
          const corrected = Boolean(adopted && (adopted.celsius !== item.celsius || adopted.humidity !== item.humidity));
          return (
            <View key={item.id} style={flags.length ? ui.warn : ui.standout}>
              <Text style={ui.body}>Original hand copy · {item.location} · {item.celsius} °C / {item.humidity}% RH</Text>
              <Text style={ui.muted}>{item.id} · {timeLabel(item.at)}{flags.length ? ` · Outside limits: ${flags.join(", ")}` : ""}</Text>
              {adopted && <Text style={ui.body}>
                Effective reading · {adopted.celsius} °C / {adopted.humidity}% RH · adopted {adopted.id}
                {adopted.decidedBy ? ` by ${adopted.decidedBy}` : ""}
              </Text>}
              {corrected && adopted && <Text style={ui.muted}>
                Correction keeps the original sampling time, place and object; the slip location “{adopted.location ?? "not given"}” is provenance only.
              </Text>}
              {pending > 0 && <Text style={ui.muted}>
                {pending} correction{pending > 1 ? "s" : ""} awaiting verification · original stays effective until one is approved
              </Text>}
            </View>
          );
        })}
      </Panel>
      <Panel title="Change explanations">
        {notes.length === 0 && <Text style={ui.muted}>No explanations recorded.</Text>}
        {notes.map(item => <Text key={item.id} style={ui.body}>{timeLabel(item.at)} · {item.text}</Text>)}
      </Panel>
    </View>
  );
}
