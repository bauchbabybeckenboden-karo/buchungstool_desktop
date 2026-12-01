// netlify/functions/_shared/kursabfrage-lauf.mjs (NEUE Datei)
//
// Ein kompletter Abgleich Kursabfrage -> Buchungstool: Kursabfrage lesen,
// Kurse lesen, Aenderungen berechnen (kursabfrage-abgleich.mjs) und - wenn
// kein Probelauf - schreiben. Wird genutzt von:
// - kursabfrage-sync.mjs   (automatisch, Aufruf aus der Kursabfrage)
// - kursabfrage-jetzt.mjs  (Knopf "Jetzt aktualisieren" im Admin)
//
// Die Aufrufer pruefen die Berechtigung. Geschrieben wird nur serverseitig
// mit SUPABASE_SERVICE_ROLE_KEY, nur in der Tabelle kurse und nur die Felder
// termin_daten, uhrzeit, ausgefallen_daten und source_gruppen_key.
// Terminzahl, Start, Ende und Preis rechnet danach der Supabase-Trigger
// kurse_abgeleitete_felder. Buchungen werden nie geaendert.

import { createClient } from "@supabase/supabase-js";
import { berechneAbgleich, heuteISOBerlin } from "./kursabfrage-abgleich.mjs";

const KURSABFRAGE_BLOB_URL =
  "https://bauch-baby-beckenboden-kursabfrage.netlify.app/.netlify/functions/blob-get";

const KURS_FELDER =
  "id,name,course_type,ist_online,source_gruppen_key,online_partner_id,uhrzeit,termine,preis,start_datum,end_datum,termin_daten,ausgefallen_daten";

const ERLAUBTE_FELDER = ["termin_daten", "uhrzeit", "ausgefallen_daten", "source_gruppen_key"];

export function supabaseAdmin() {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase-Zugang auf dem Server nicht gesetzt");
  return createClient(url, key, { auth: { persistSession: false } });
}

// Liest einen Blob der Kursabfrage. Fehler -> Exception (dann wird nichts geschrieben).
async function holeBlob(key, pflicht) {
  const res = await fetch(`${KURSABFRAGE_BLOB_URL}?key=${encodeURIComponent(key)}`, {
    headers: { "Cache-Control": "no-cache" },
  });
  if (res.status === 404) {
    if (pflicht) throw new Error(`Kursabfrage: ${key} nicht gefunden`);
    return {};
  }
  if (!res.ok) throw new Error(`Kursabfrage antwortete mit ${res.status} fuer ${key}`);
  const daten = await res.json();
  if (!daten || typeof daten !== "object" || Array.isArray(daten)) {
    throw new Error(`Kursabfrage: ${key} hat ein unerwartetes Format`);
  }
  return daten;
}

// Fuehrt den Abgleich aus. Wirft bei Lesefehlern (dann wird nichts geschrieben).
export async function fuehreAbgleichDurch({ dryRun }) {
  const [gruppen, removed, notizen] = await Promise.all([
    holeBlob("bbb_gruppen_v2", true),
    holeBlob("bbb_removed_v2", false),
    holeBlob("bbb_notizen_v2", false),
  ]);
  if (Object.keys(gruppen).length === 0) throw new Error("Kursabfrage liefert keine Gruppen - Abbruch");

  const supabase = supabaseAdmin();
  const { data: kurse, error } = await supabase.from("kurse").select(KURS_FELDER);
  if (error) throw new Error("Kurse laden: " + error.message);

  const heute = heuteISOBerlin();
  const { geprueft, aenderungen, hinweise } = berechneAbgleich(kurse, { gruppen, removed, notizen }, heute);

  const fehler = [];
  let geschrieben = 0;
  if (!dryRun) {
    // Praesenzkurse (mit neuem Schluessel) zuerst, dann Online-Partner
    const reihenfolge = [...aenderungen].sort((a, b) => Number(a.ist_online) - Number(b.ist_online));
    for (const a of reihenfolge) {
      const update = Object.fromEntries(Object.entries(a.update).filter(([k]) => ERLAUBTE_FELDER.includes(k)));
      const { error: e } = await supabase
        .from("kurse")
        .update({ ...update, updated_at: new Date().toISOString() })
        .eq("id", a.id);
      if (e) fehler.push({ kurs: a.id, name: a.name, fehler: e.message });
      else geschrieben++;
    }
    if (fehler.length) console.error("[kursabfrage-abgleich] Fehler:", JSON.stringify(fehler));
  }

  return {
    ok: fehler.length === 0,
    dryRun,
    heute,
    geprueft,
    zu_aendern: aenderungen.length,
    geschrieben,
    aenderungen: aenderungen.map(({ update, ...rest }) => rest),
    hinweise,
    fehler,
  };
}
