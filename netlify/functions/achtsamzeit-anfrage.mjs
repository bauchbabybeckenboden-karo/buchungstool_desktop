// AchtsamZeit-Anfrage (Seite /kurse/achtsamzeit) -> Apps Script BBB 1 Vor dem Kurs.
//
// Ablauf: Die Seite schickt die Anfrage hierher. Diese Funktion prüft alle
// Eingaben und reicht sie mit dem geheimen Token an die Web-App von BBB 1
// weiter (Aktion "azAnfrage"). Dort landet sie im Tab "AchtsamZeit" der
// Kontakte-Tabelle, Karo bekommt eine Mail an kontakt@wunderwerk-frau.de.
// Bestätigt wird später in der Admin-App (Kachel "Offene Anfragen").
//
// Sicherheit:
// - Die Web-App von BBB 1 nimmt nur Aufrufe mit gültigem Token an. Das Token
//   steht nur hier als Netlify-Umgebungsvariable, nie im Browser.
// - Alle Felder werden hier geprüft und gekürzt, Apps Script prüft erneut.
// - Verstecktes Feld "website" gegen Spam-Roboter, Mengenbegrenzung pro
//   E-Mail-Adresse in Apps Script.
//
// Netlify-Umgebungsvariablen (Projekt bauch-baby-beckenboden-buchungen):
//   GAS_URL_BBB1   Web-App-URL von BBB 1 Vor dem Kurs (endet auf /exec),
//                  derselbe Wert wie GAS_URL_BBB1 in der Admin-App
//   GAS_TOKEN      dasselbe geheime Token wie GAS_TOKEN in der Admin-App
//   VITE_SUPABASE_URL (vorhanden, für die Prüfung der Foto-Adresse)

const MAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const FORMATE = ["Somatic Yoga", "Somatic Körpermitte"];
const TAGESZEITEN = ["vormittags", "nachmittags", "abends", "egal"];

const text = (v, max) => String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
const json = (status, daten) =>
  new Response(JSON.stringify(daten), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

function heuteBerlin() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date());
}

function pruefen(d) {
  const format = text(d.format, 40);
  if (!FORMATE.includes(format)) throw new Error("Bitte wähle Somatic Yoga oder Somatic Körpermitte.");

  const heute = heuteBerlin();
  const grenze = new Date(Date.now() + 550 * 86400000).toISOString().slice(0, 10);
  const roh = Array.isArray(d.wunschtermine) ? d.wunschtermine.slice(0, 3) : [];
  const wunschtermine = roh
    .map((w) => ({ datum: text(w?.datum, 10), tageszeit: text(w?.tageszeit, 20) }))
    .filter((w) => w.datum);
  if (wunschtermine.length < 1) throw new Error("Bitte gib mindestens einen Wunschtermin an.");
  for (const w of wunschtermine) {
    if (!ISO.test(w.datum) || w.datum < heute || w.datum > grenze) throw new Error("Ein Wunschtermin liegt in der Vergangenheit oder zu weit in der Zukunft.");
    if (!TAGESZEITEN.includes(w.tageszeit)) w.tageszeit = "egal";
  }

  const vorname = text(d.vorname, 60);
  const nachname = text(d.nachname, 60);
  const email = text(d.email, 120).toLowerCase();
  const telefon = text(d.telefon, 40);
  if (!vorname || !nachname) throw new Error("Bitte gib Deinen Vor- und Nachnamen ein.");
  if (!MAIL.test(email)) throw new Error("Bitte gib eine gültige E-Mail-Adresse ein.");
  if (!telefon) throw new Error("Bitte gib Deine Telefonnummer ein.");

  const weitere = (Array.isArray(d.weitere) ? d.weitere.slice(0, 5) : [])
    .map((p) => ({ name: text(p?.name, 80), email: text(p?.email, 120).toLowerCase() }))
    .filter((p) => p.name);
  for (const p of weitere) {
    if (p.email && !MAIL.test(p.email)) throw new Error(`Die E-Mail-Adresse von ${p.name} stimmt nicht.`);
  }

  const gutscheinNr = text(d.gutscheinNr, 20).toUpperCase().replace(/\s+/g, "");
  if (gutscheinNr && !/^[A-Z0-9-]{2,20}$/.test(gutscheinNr)) throw new Error("Die Gutscheinnummer stimmt nicht.");

  const fotoBasis = `${String(process.env.VITE_SUPABASE_URL || "").replace(/\/$/, "")}/storage/v1/object/public/gutschein-fotos/`;
  let gutscheinFotoUrl = text(d.gutscheinFotoUrl, 300);
  if (gutscheinFotoUrl && !(fotoBasis.length > 40 && gutscheinFotoUrl.startsWith(fotoBasis) && /^[\w.-]+$/.test(gutscheinFotoUrl.slice(fotoBasis.length)))) {
    gutscheinFotoUrl = "";
  }

  const c = d.consent || {};
  if (!(c.dsgvo === true && c.agb === true && c.antirassismus === true)) throw new Error("Bitte bestätige Datenschutz, AGB und unser Miteinander.");

  return {
    format,
    wunschtermine,
    vorname,
    nachname,
    email,
    telefon,
    weitere,
    gutscheinNr,
    gutscheinFotoUrl,
    nachricht: text(d.nachricht, 1000),
  };
}

export default async (req) => {
  if (req.method !== "POST") return json(405, { ok: false, fehler: "POST erwartet" });
  let d;
  try {
    d = await req.json();
  } catch {
    return json(400, { ok: false, fehler: "Ungültige Anfrage" });
  }
  // Honeypot: Menschen sehen dieses Feld nicht. Freundlich "ok" sagen, nichts tun.
  if (text(d?.website, 100)) return json(200, { ok: true });

  let anfrage;
  try {
    anfrage = pruefen(d || {});
  } catch (e) {
    return json(400, { ok: false, fehler: e.message });
  }

  const url = process.env.GAS_URL_BBB1 || "";
  const token = process.env.GAS_TOKEN || "";
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url) || token.length < 32) {
    console.error("[achtsamzeit-anfrage] GAS_URL_BBB1 oder GAS_TOKEN fehlt");
    return json(500, { ok: false, fehler: "Die Anfrage kann gerade nicht angenommen werden." });
  }

  try {
    const r = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ aktion: "azAnfrage", anfrage, adminToken: token }),
      redirect: "follow",
    });
    const antwort = await r.json().catch(() => null);
    if (!antwort?.ok) {
      console.error("[achtsamzeit-anfrage] Apps Script:", antwort?.fehler || r.status);
      return json(502, { ok: false, fehler: antwort?.oeffentlich || "Die Anfrage konnte gerade nicht gesendet werden." });
    }
    return json(200, { ok: true });
  } catch (e) {
    console.error("[achtsamzeit-anfrage] Fehler:", e);
    return json(502, { ok: false, fehler: "Die Anfrage konnte gerade nicht gesendet werden." });
  }
};

export const config = { path: "/.netlify/functions/achtsamzeit-anfrage" };
