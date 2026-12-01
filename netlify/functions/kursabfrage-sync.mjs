// netlify/functions/kursabfrage-sync.mjs
//
// Automatischer Abgleich Kursabfrage -> Buchungstool.
// Wird von der Kursabfrage nach jedem Speichern im Admin aufgerufen
// (kein Zeitplan, kein Polling).
//
// Aufruf: POST, Header "x-sync-token" = Netlify-Umgebungsvariable
// KURSABFRAGE_SYNC_TOKEN. Body (optional): { "dryRun": true } -> nur anzeigen,
// was sich aendern wuerde, nichts schreiben.
//
// Die Funktion nimmt KEINE Kursdaten vom Aufrufer an: sie liest die
// Kursabfrage und die Kurse selbst. Was geschrieben wird, steht in
// _shared/kursabfrage-lauf.mjs. Buchungen werden nie geaendert.

import { timingSafeEqual } from "node:crypto";
import { fuehreAbgleichDurch } from "./_shared/kursabfrage-lauf.mjs";

const SYNC_TOKEN = (process.env.KURSABFRAGE_SYNC_TOKEN || "").trim();

function antwort(status, daten) {
  return new Response(JSON.stringify(daten, null, 2), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function tokenStimmt(gesendet) {
  if (!SYNC_TOKEN || !gesendet) return false;
  const a = Buffer.from(gesendet);
  const b = Buffer.from(SYNC_TOKEN);
  return a.length === b.length && timingSafeEqual(a, b);
}

export default async (req) => {
  if (req.method !== "POST") return antwort(405, { ok: false, fehler: "POST erwartet" });
  if (!SYNC_TOKEN) return antwort(500, { ok: false, fehler: "KURSABFRAGE_SYNC_TOKEN ist nicht gesetzt" });
  if (!tokenStimmt((req.headers.get("x-sync-token") || "").trim())) {
    return antwort(401, { ok: false, fehler: "Nicht autorisiert" });
  }

  let dryRun = false;
  try {
    const body = await req.json();
    dryRun = body?.dryRun === true;
  } catch {
    // leerer Body = echter Abgleich
  }

  try {
    const ergebnis = await fuehreAbgleichDurch({ dryRun });
    return antwort(ergebnis.ok ? 200 : 500, ergebnis);
  } catch (e) {
    console.error("[kursabfrage-sync]", e.message);
    return antwort(500, { ok: false, dryRun, fehler: e.message });
  }
};

export const config = { path: "/.netlify/functions/kursabfrage-sync" };
