// Preisformel laut Karos Preisliste:
// - Schwangerfit: 16,40 € je Termin, aufgerundet auf den nächsten vollen Euro (nur wenn nicht schon rund)
// - Mamafit, Somatic Yoga, Somatic Körpermitte & Beckenboden: 16 € je Termin
// - Kombikurse: (Kurspreis + Kurspreis) - 10 €
//
// Rechnung in Cent (ganzzahlig), um Fließkomma-Rundungsfehler zu vermeiden.

const RATE_CENTS = {
  schwangerfit: 1640,
  mamafit: 1600,
  'somatic-yoga': 1600,
  'koerpermitte-beckenboden': 1600,
}

// Preis (in Cent) für einen einzelnen Kursbestandteil, aufgerundet auf den vollen Euro.
function komponentenPreisCents(courseTypeSlug, termine) {
  const rate = RATE_CENTS[courseTypeSlug]
  if (!rate || !termine) return null
  const rawCents = rate * Number(termine)
  return Math.ceil(rawCents / 100) * 100
}

// Gesamtpreis inkl. Kombikurs-Rabatt (10 € Abzug, wenn zusätzliche Kursarten angegeben sind).
export function calculatePreis(courseTypeSlug, termine, zusatzCourseTypes = []) {
  const alleTypen = [courseTypeSlug, ...zusatzCourseTypes].filter(Boolean)
  if (alleTypen.length === 0) return null

  const teilpreiseCents = alleTypen.map((slug) => komponentenPreisCents(slug, termine))
  if (teilpreiseCents.some((p) => p === null)) return null

  const summeCents = teilpreiseCents.reduce((a, b) => a + b, 0)
  const preisCents = alleTypen.length > 1 ? summeCents - 1000 : summeCents
  return preisCents / 100
}

// Einzelpreis eines Kurses ohne Kombi (nach der Regel oben aus der Terminzahl) -
// für die Kachel "nur dieser Kurs" bei Kursen mit Partnerkurs.
export function einzelPreis(course) {
  const p = calculatePreis(course.course_type, course.termine, [])
  return p !== null ? p : Number(course.preis)
}

// Preis eines Kombikurses mit Partnerkurs (z.B. Körpermitte + Mamafit): beide
// Teilpreise nach der jeweiligen Terminzahl, abzüglich 10 € Kombi-Rabatt.
export function calculateKombiPartnerPreis(slug1, termine1, slug2, termine2) {
  const p1 = komponentenPreisCents(slug1, termine1)
  const p2 = komponentenPreisCents(slug2, termine2)
  if (p1 === null || p2 === null) return null
  return (p1 + p2 - 1000) / 100
}

// Kombi-Preis zweier Kurse live aus deren Terminzahlen (Einzelpreise werden nicht
// kombiniert gespeichert).
export function kombiPreis(course, partner) {
  const p = calculateKombiPartnerPreis(course.course_type, course.termine, partner.course_type, partner.termine)
  return p !== null ? p : Number(course.preis) + Number(partner.preis) - 10
}

// Preisformel für Kombi-Pakete (zwei eigenständige, unabhängige Kurse zu einer
// gemeinsamen Buchung gebündelt - anders als der Kombikurs-Rabatt oben, der
// denselben Kurs nur auf einer zweiten Kursseite zusätzlich anzeigt).
//
// Vorgabe von Karo: Der Paketpreis liegt IMMER 10-11% unter der Summe der
// beiden Einzelpreise, gerundet auf 5€-Schritte. Da nicht jede Summe exakt
// einen 5€-Wert in diesem schmalen Korridor hat, wird unter allen 5€-Schritten
// derjenige gewählt, dessen Rabatt am nächsten an (oder innerhalb) 10-11% liegt.
export function calculatePaketPreis(preis1, preis2) {
  const p1 = Number(preis1)
  const p2 = Number(preis2)
  if (!p1 || !p2) return null
  const summe = p1 + p2

  let bester = null
  let besteAbweichung = Infinity
  for (let preis = 0; preis <= summe; preis += 5) {
    const rabattProzent = ((summe - preis) / summe) * 100
    const abweichung =
      rabattProzent >= 10 && rabattProzent <= 11
        ? 0
        : Math.min(Math.abs(rabattProzent - 10), Math.abs(rabattProzent - 11))
    if (abweichung < besteAbweichung) {
      besteAbweichung = abweichung
      bester = preis
    }
  }
  return bester
}

// Von Karo manuell gesetzter Rabattpreis (z.B. um einen Kurs attraktiver zu
// machen), falls für den Kurs aktiviert - sonst der normale Listenpreis.
// Unabhängig von der automatischen Reduzierung für späte Anmeldungen unten,
// die zusätzlich (weiter) auf diesen Grundpreis angewendet wird.
export function effektiverGrundpreis(course) {
  if (!course) return null
  if (course.rabatt_aktiv && course.rabatt_preis != null) return Number(course.rabatt_preis)
  return Number(course.preis)
}

// Heutiges Datum als "YYYY-MM-DD" in der Zeitzone Europe/Berlin - gleiches
// Format wie die Einträge in termin_daten, damit ein einfacher String-
// Vergleich reicht (kein Date-Parsing/Zeitzonen-Ärger).
function heuteISOBerlin() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date())
}

// Anzahl der Einzeltermine eines Kurses, die bereits in der Vergangenheit
// liegen (heutiger Termin zählt noch nicht als "vergangen"). Ohne einzelne
// Termindaten (termin_daten, z.B. bei von Hand angelegten Kursen ohne
// Kursabfrage-Import) kann das nicht ermittelt werden - dann sicherheitshalber
// 0, also kein Abzug.
export function vergangeneTermine(course) {
  if (!course || !Array.isArray(course.termin_daten) || course.termin_daten.length === 0) return 0
  const heute = heuteISOBerlin()
  return course.termin_daten.filter((d) => d < heute).length
}

// Quereinstieg (Stand 14.11.2026, Vorgabe Karo): Hat ein Kurs schon begonnen
// (mind. ein Termin vorbei), kostet jede noch offene Stunde pauschal 17 € -
// wie eine Schnupperstunde. Teilbuchungen sollen bewusst nicht günstiger sein
// als der ganze Kurs. Bei Kombikurs/Paket zählen die offenen Stunden beider
// Kurse. Nie teurer als der normale Preis. Solange noch kein Termin vorbei
// ist, gilt der normale Preis.
// (Die Spalte kurse.reduzierung_pro_termin wird dafür nicht mehr verwendet.)
export const QUEREINSTIEG_PREIS_PRO_STUNDE = 17

export function offeneTermine(course) {
  if (!course || !Array.isArray(course.termin_daten) || course.termin_daten.length === 0) return 0
  return Math.max(0, course.termin_daten.length - vergangeneTermine(course))
}

export function istQuereinstieg(...courses) {
  return courses.some((course) => course && vergangeneTermine(course) > 0)
}

export function reduzierterPreis(basisPreis, ...courses) {
  if (!istQuereinstieg(...courses)) return Number(basisPreis)
  const offen = courses.reduce((summe, course) => summe + offeneTermine(course), 0)
  return Math.min(Number(basisPreis), offen * QUEREINSTIEG_PREIS_PRO_STUNDE)
}

// Rabattcodes (Stand 20.12.2026, Vorgabe Karo):
// - Gilt nur für ganze Kurse (auch beim Quereinstieg), nie für Einzelstunden.
//   Ob ein Code gültig ist, entscheidet ausschließlich die Datenbank
//   (Trigger buchungen_rabatt_pruefen). Hier wird nur gerechnet.
// - Prozent auf den Preis, auf volle Euro ABgerundet (zugunsten der Teilnehmerin).
// - Nicht mit Kombi-Rabatt (10 €) bzw. Paketpreis kombinierbar: Es gilt der
//   für die Teilnehmerin günstigere Preis.
//   preisOhneCode   = was sie ohne Code zahlen würde (inkl. Kombi-/Paketrabatt)
//   basisFuerCode   = worauf der Code gerechnet wird (Kombi/Paket: Summe der
//                     Einzelpreise OHNE Kombi-/Paketrabatt, jeweils nach Quereinstieg)
export function preisNachRabattcode(basisFuerCode, prozent) {
  const basis = Number(basisFuerCode)
  const p = Number(prozent)
  if (!Number.isFinite(basis) || !Number.isFinite(p) || p <= 0) return basis
  return Math.floor((basis * (100 - p)) / 100)
}

export function rabattAnwenden({ preisOhneCode, basisFuerCode, prozent }) {
  const ohne = Number(preisOhneCode)
  if (!prozent) return { preis: ohne, rabattBetrag: 0, codeAngewendet: false }
  const mitCode = preisNachRabattcode(basisFuerCode ?? ohne, prozent)
  if (mitCode < ohne) return { preis: mitCode, rabattBetrag: Math.round((ohne - mitCode) * 100) / 100, codeAngewendet: true }
  return { preis: ohne, rabattBetrag: 0, codeAngewendet: false }
}

// Basis für den Code bei einem Kurs-Paket: Summe der beiden Kurspreise
// (ohne Paketrabatt), nach Quereinstieg-Regel.
export function codeBasisPaket(kurs1, kurs2) {
  return reduzierterPreis(effektiverGrundpreis(kurs1) + effektiverGrundpreis(kurs2), kurs1, kurs2)
}

// Basis für den Code bei einem Kombikurs mit Partnerkurs: beide Teilpreise
// ohne die 10 € Kombi-Rabatt, nach Quereinstieg-Regel.
export function codeBasisKombi(kurs, partner) {
  return reduzierterPreis(einzelPreis(kurs) + einzelPreis(partner), kurs, partner)
}

// Basis für den Code bei einem Einzelkurs. Ein Kurs mit Zusatz-Kursart
// (zusatz_course_types) hat die 10 € Kombi-Rabatt schon im Preis - dafür
// wird der Code auf den Preis OHNE diese 10 € gerechnet.
// solo = "nur dieser Kurs" bei einem Kurs mit Partnerkurs.
export function codeBasisEinzel(kurs, solo = false) {
  const grund = solo ? einzelPreis(kurs) : effektiverGrundpreis(kurs)
  const hatKombi = !solo && Array.isArray(kurs.zusatz_course_types) && kurs.zusatz_course_types.length > 0
  return reduzierterPreis(hatKombi ? grund + 10 : grund, kurs)
}

// Freundliche Hinweise zum Status aus der Datenbank (rabattcode_pruefen).
export const RABATT_HINWEISE = {
  unbekannt: 'Diesen Code kenne ich leider nicht. Du kannst trotzdem ganz normal zum regulären Preis buchen.',
  inaktiv: 'Dieser Code ist gerade nicht aktiv. Du kannst trotzdem ganz normal zum regulären Preis buchen.',
  abgelaufen: 'Dieser Code ist leider abgelaufen. Du kannst trotzdem ganz normal zum regulären Preis buchen.',
  noch_nicht_gueltig: 'Dieser Code gilt noch nicht. Du kannst trotzdem ganz normal zum regulären Preis buchen.',
  nicht_fuer_kurs: 'Dieser Code gilt leider nicht für diesen Kurs. Du kannst trotzdem ganz normal zum regulären Preis buchen.',
  einzelstunde: 'Rabattcodes gelten nur für ganze Kurse, nicht für Einzelstunden.',
  bereits_genutzt: 'Du hast diesen Code in diesem Aktionszeitraum schon genutzt. Du kannst trotzdem ganz normal zum regulären Preis buchen.',
}
