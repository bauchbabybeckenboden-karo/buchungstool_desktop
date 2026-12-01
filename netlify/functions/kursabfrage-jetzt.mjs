// netlify/functions/kursabfrage-jetzt.mjs (NEUE Datei)
//
// Knopf "Jetzt aktualisieren" im Admin: startet denselben Abgleich wie
// kursabfrage-sync.mjs, aber fuer die eingeloggte Admin-Person.
//
// Sicherheit (alles hier auf dem Server):
// - Header "Authorization: Bearer <Supabase-Zugangstoken>" der Anmeldung im
//   Admin. Das Token wird bei Supabase geprueft (auth.getUser).
// - Ist die Netlify-Umgebungsvariable ADMIN_EMAILS gesetzt (Komma-Liste),
//   duerfen nur diese Adressen den Abgleich starten. Ohne ADMIN_EMAILS
//   gilt dieselbe Regel wie in der Datenbank: jede eingeloggte Person.
// - Der Browser schickt keine Kursdaten; geschrieben wird nur serverseitig.
//
// Body (optional): { "dryRun": true } -> nur anzeigen, nichts schreiben.

import { fuehreAbgleichDurch, supabaseAdmin } from "./_shared/kursabfrage-lauf.mjs";

function antwort(status, daten) {
  return new Response(JSON.stringify(daten), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function istAdmin(req) {
  const m = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") || "");
  if (!m) return false;
  const { data, error } = await supabaseAdmin().auth.getUser(m[1].trim());
  if (error || !data?.user) return false;
  const erlaubt = (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (erlaubt.length === 0) return true;
  return erlaubt.includes((data.user.email || "").toLowerCase());
}

export default async (req) => {
  if (req.method !== "POST") return antwort(405, { ok: false, fehler: "POST erwartet" });

  try {
    if (!(await istAdmin(req))) return antwort(401, { ok: false, fehler: "Nicht autorisiert - bitte neu einloggen" });
  } catch (e) {
    console.error("[kursabfrage-jetzt] Pruefung:", e.message);
    return antwort(500, { ok: false, fehler: e.message });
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
    console.error("[kursabfrage-jetzt]", e.message);
    return antwort(500, { ok: false, dryRun, fehler: e.message });
  }
};

export const config = { path: "/.netlify/functions/kursabfrage-jetzt" };
