import { Fragment, useEffect, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import styles from './Booking.module.css'
import { AgbLink, AgbRahmen } from '../components/AgbBox.jsx'
import { getCourseTypeBySlug } from '../courseTypes.js'
import { supabase } from '../supabase.js'
import { reduzierterPreis, effektiverGrundpreis, vergangeneTermine, einzelPreis, kombiPreis, istQuereinstieg, offeneTermine, QUEREINSTIEG_PREIS_PRO_STUNDE, rabattAnwenden, codeBasisEinzel, codeBasisKombi, codeBasisPaket, RABATT_HINWEISE } from '../pricing.js'

function formatDatumDE(isoDatum) {
  if (!isoDatum) return ''
  const [jahr, monat, tag] = isoDatum.split('-')
  return `${tag}.${monat}.${jahr}`
}

// Kurzformat ohne Jahr, z.B. "23.10." - fürs Aneinanderreihen mehrerer Termine.
function formatDatumKurz(isoDatum) {
  if (!isoDatum) return ''
  const [, monat, tag] = isoDatum.split('-')
  return `${tag}.${monat}.`
}

const WOCHENTAGE_PLURAL = [
  'Sonntags', 'Montags', 'Dienstags', 'Mittwochs', 'Donnerstags', 'Freitags', 'Samstags',
]

// Ermittelt den Wochentag (als "Freitags" o.ä.) aus dem ersten Einzeltermin
// bzw. dem Start-Datum eines Kurses, für die kleine Beschriftung über jeder
// Termin-Kachel.
function wochentagVonKurs(course) {
  const datum = (course.termin_daten && course.termin_daten[0]) || course.start_datum
  if (!datum) return ''
  const tag = new Date(datum + 'T00:00:00').getDay()
  return WOCHENTAGE_PLURAL[tag] || ''
}

// "23.10., 30.10., 13.11., 20.11. & 27.11.2026" - alle bis auf den letzten
// Termin kurz (ohne Jahr), der letzte mit vollem Jahr und "&" davor.
function formatTerminlisteKurz(dates) {
  if (!dates || dates.length === 0) return ''
  if (dates.length === 1) return formatDatumDE(dates[0])
  const vorherige = dates.slice(0, -1).map(formatDatumKurz).join(', ')
  const letzter = formatDatumDE(dates[dates.length - 1])
  return `${vorherige} & ${letzter}`
}

// Hinweis beim Quereinstieg: 17 € pro noch offener Stunde (siehe pricing.js)
function quereinstiegHinweis(...courses) {
  if (!istQuereinstieg(...courses)) return ''
  const offen = courses.reduce((summe, c) => summe + offeneTermine(c), 0)
  return ` – Quereinstieg: ${offen} ${offen === 1 ? 'verbleibende Stunde' : 'verbleibende Stunden'} à ${QUEREINSTIEG_PREIS_PRO_STUNDE} €`
}

// Heutiges Datum (Europe/Berlin) als "YYYY-MM-DD"
function heuteBerlinISO() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date())
}

// Ein Kurs ist beendet, wenn sein letzter Termin vor heute liegt - dann wird er
// auf der Buchungsseite nicht mehr angeboten (sonst stünde dort z.B. ein
// Restpreis von 2 € für einen Kurs, der schon vorbei ist).
function kursBeendet(course) {
  if (!course) return true
  const daten = Array.isArray(course.termin_daten) && course.termin_daten.length > 0 ? [...course.termin_daten].sort() : []
  const letzter = daten.length > 0 ? daten[daten.length - 1] : course.end_datum || course.start_datum
  if (!letzter) return false
  return letzter < heuteBerlinISO()
}

function terminDatenOderRange(course) {
  if (course.termin_daten && course.termin_daten.length > 0) return course.termin_daten
  if (course.start_datum && course.end_datum) return [course.start_datum, course.end_datum]
  return []
}

// Eine einzelne Termin-Kachel im Stil von Karos bisheriger, von Hand
// gepflegter Setmore-Einbindung (Tabler-Icons, "Wenige Plätze
// verfügbar"-Hinweis, Pin + Terminliste) - hier automatisch aus den
// Kursdaten erzeugt statt manuell im HTML-Block getippt.
// Welche Kurstypen als Kombi zusammen gebucht werden können (gilt automatisch für
// alle Kurse, die zeitgleich laufen - Karo muss nichts pro Kurs einstellen).
const KOMBI_REGELN = {
  'somatic-yoga': ['koerpermitte-beckenboden'],
  'koerpermitte-beckenboden': ['mamafit', 'somatic-yoga'],
  mamafit: ['koerpermitte-beckenboden'],
}
const ALLE_KOMBI_TYPEN = [...new Set(Object.entries(KOMBI_REGELN).flat(2))]

function laeuftZeitgleich(a, b) {
  if (!a.start_datum || !b.start_datum) return false
  const aEnde = a.end_datum || a.start_datum
  const bEnde = b.end_datum || b.start_datum
  return a.start_datum <= bEnde && b.start_datum <= aEnde
}

// Manuell im Admin gesetzte Zusatz-Partner (Sonderfälle, normalerweise leer).
function manuellePartnerIds(c) {
  if (!c) return []
  if (Array.isArray(c.kombi_partner_ids) && c.kombi_partner_ids.length > 0) return c.kombi_partner_ids
  return c.kombi_partner_id ? [c.kombi_partner_id] : []
}

function TerminBox({ course, partner, solo, label, comboLabel, spotsLeft, selected, onSelect }) {
  const datum = course.termin_daten?.[0] || course.start_datum
  const zeitpunkt = `${formatDatumDE(datum)} · ${course.uhrzeit || ''}`.trim()
  // Der Kursname wird mit in die kleine Beschriftungszeile aufgenommen, damit
  // z.B. Online-Termine (Karo benennt diese selbst entsprechend, etwa
  // "Mamafit Online") für Teilnehmerinnen auch auf der Kachel erkennbar sind -
  // ohne ein zusätzliches, separates "ONLINE"-Badge auf der Liste.
  // "Quereinstieg": Kurse, die schon laufen (mind. ein Termin bereits
  // stattgefunden), aber noch buchbar sind, werden direkt in der ersten
  // Zeile neben dem Namen entsprechend beschriftet - so ist auf einen Blick
  // klar, dass man hier später einsteigt statt von Anfang an dabei zu sein.
  const bereitsGestartet = vergangeneTermine(course) > 0
  const kombiMit = comboLabel || solo ? [] : (course.zusatz_course_types || []).map((slug) => getCourseTypeBySlug(slug)?.label || slug)
  // "Vor Ort" / "Online" vorne in der Beschriftung, damit auf einen Blick klar
  // ist, welche Variante die Kachel ist. Online-Kurse, deren Name schon
  // "Online" enthält, bekommen den Zusatz nicht doppelt.
  const modus = course.ist_online ? (/\bonline\b/i.test(course.name || '') ? '' : 'Online') : 'Vor Ort'
  const beschriftungBasis = [modus, label, course.name].filter(Boolean).join(' · ')
  const beschriftung = solo
    ? beschriftungBasis
    : kombiMit.length > 0 ? `${beschriftungBasis} · Kombi mit ${kombiMit.join(' & ')}` : beschriftungBasis
  let titelText
  let istWarnung = false
  if (comboLabel) {
    titelText = `PLUS ${comboLabel} ab ${zeitpunkt}`
  } else if (spotsLeft !== null && spotsLeft <= 0) {
    // "Vor Ort ausgebucht" nur, wenn es tatsächlich einen Online-Partnerkurs
    // gibt, auf den ausgewichen werden kann (siehe online_partner_id) - der
    // wird durch den DB-Trigger automatisch sichtbar und erscheint als eigene
    // Kachel direkt in der Liste. Ohne Online-Alternative bleibt es schlicht
    // "Ausgebucht", da "Vor Ort" sonst irreführend wäre.
    titelText = `${course.online_partner_id ? 'Vor Ort ausgebucht' : 'Ausgebucht'} ${zeitpunkt}`
    istWarnung = true
  } else if (spotsLeft !== null) {
    // Freie Plätze durchgängig anzeigen (nicht erst ab wenigen Plätzen) -
    // solange der Kurs noch vor Ort buchbar ist, bis er ggf. auf "nur noch
    // online" umspringt.
    titelText = `${zeitpunkt} · noch ${spotsLeft} ${spotsLeft === 1 ? 'Platz' : 'Plätze'} frei`
    istWarnung = spotsLeft <= 3
  } else {
    titelText = zeitpunkt
  }

  const ausgebucht = spotsLeft !== null && spotsLeft <= 0
  const terminliste = formatTerminlisteKurz(terminDatenOderRange(course))
  const partnerListe = partner ? formatTerminlisteKurz(terminDatenOderRange(partner)) : ''
  const partnerLabel = partner ? (getCourseTypeBySlug(partner.course_type)?.label || partner.course_type) : ''

  // Grundpreis: entweder Karos manuell gesetzter Rabattpreis (falls für den
  // Kurs aktiviert) oder der normale Listenpreis. Wer erst nach Kursbeginn
  // bucht, zahlt zusätzlich nur noch für die verbleibenden Termine (siehe
  // pricing.js) - beides wird unten getrennt angezeigt, damit ein echter
  // Rabatt nicht mit der automatischen Späte-Anmeldung-Reduzierung verwechselt
  // wird.
  const grundpreis = solo ? einzelPreis(course) : partner ? kombiPreis(course, partner) : effektiverGrundpreis(course)
  const effektivPreis = reduzierterPreis(grundpreis, course, partner)
  const rabattiert = !solo && !partner && grundpreis < Number(course.preis)

  const klassen = [styles.termineBox]
  if (istWarnung) klassen.push(styles.termineBoxHighlight)
  if (selected) klassen.push(styles.termineBoxSelected)
  if (ausgebucht) klassen.push(styles.termineBoxDisabled)

  return (
    <div
      className={klassen.join(' ')}
      onClick={() => { if (!ausgebucht) onSelect(course.id) }}
      role="button"
      tabIndex={ausgebucht ? -1 : 0}
    >
      <i className={`ti ti-calendar ${styles.termineIcon}`} />
      <div className={styles.termineTextGroup}>
        <p className={styles.termineLabel}>
          {beschriftung}
          {bereitsGestartet && ' · Quereinstieg'}
        </p>
        <p className={`${styles.termineText} ${styles.termineTextBold}`}>{titelText}</p>
        <p className={styles.termineText}>
          {course.termine} Termine ·{' '}
          {comboLabel ? (
            'Preis siehe Anmeldung'
          ) : (
            <>
              {effektivPreis}€
              {rabattiert && ` statt ${course.preis}€`}
              {rabattiert && course.rabatt_hinweis && ` (rabattiert ${course.rabatt_hinweis})`}
              {quereinstiegHinweis(course, partner)}
            </>
          )}
        </p>
        {terminliste && <p className={styles.termineDatesLine}>📍 {terminliste}</p>}
        {partner && (
          <p className={styles.termineDatesLine}>
            + {partnerLabel} ({partner.name}): 📍 {partnerListe}
          </p>
        )}
      </div>
      {!ausgebucht && <i className={`ti ti-arrow-right ${styles.termineArrow}`} />}
    </div>
  )
}

// Kachel für ein Kombi-Paket (zwei eigenständige Kurse zu einer Buchung
// gebündelt) - im selben Kachel-Stil wie TerminBox, listet aber beide
// zugrundeliegenden Kurstermine untereinander auf.
function PaketBox({ paket, spotsLeft, selected, onSelect }) {
  const ausgebucht = spotsLeft !== null && spotsLeft <= 0
  const wenigePlaetze = !ausgebucht && spotsLeft !== null && spotsLeft <= 3

  // Reduzierung gilt für beide gebündelten Kurse einzeln - wer erst nach
  // Beginn eines oder beider Kurse bucht, zahlt entsprechend weniger.
  const effektivPreis = reduzierterPreis(paket.preis, paket.kurs1, paket.kurs2)
  const paketOnline = !!(paket.kurs1?.ist_online && paket.kurs2?.ist_online)

  let titelText = paket.name
  if (ausgebucht) titelText = `Ausgebucht — ${paket.name}`
  // Freie Plätze durchgängig anzeigen, nicht erst ab wenigen Plätzen (siehe
  // TerminBox) - Kurs-Pakete haben keinen Online-Partner, daher bleibt es
  // bei "Ausgebucht" ohne "Vor Ort".
  else if (spotsLeft !== null) {
    titelText = `${paket.name} · noch ${spotsLeft} ${spotsLeft === 1 ? 'Platz' : 'Plätze'} frei`
  }

  const klassen = [styles.termineBox]
  if (wenigePlaetze) klassen.push(styles.termineBoxHighlight)
  if (selected) klassen.push(styles.termineBoxSelected)
  if (ausgebucht) klassen.push(styles.termineBoxDisabled)

  function kursZeile(kurs) {
    const datum = kurs.termin_daten?.[0] || kurs.start_datum
    const terminliste = formatTerminlisteKurz(terminDatenOderRange(kurs))
    const typLabel = getCourseTypeBySlug(kurs.course_type)?.label || kurs.course_type
    return (
      <p className={styles.termineText} key={kurs.id}>
        {typLabel} ab {formatDatumDE(datum)}{kurs.uhrzeit ? ` · ${kurs.uhrzeit}` : ''}
        {terminliste ? <><br />📍 {terminliste}</> : null}
      </p>
    )
  }

  return (
    <div
      className={klassen.join(' ')}
      onClick={() => { if (!ausgebucht) onSelect(paket.id) }}
      role="button"
      tabIndex={ausgebucht ? -1 : 0}
    >
      <i className={`ti ti-box ${styles.termineIcon}`} />
      <div className={styles.termineTextGroup}>
        <p className={styles.termineLabel}>Kurs-Paket · {paketOnline ? 'Online' : 'Vor Ort'}</p>
        <p className={`${styles.termineText} ${styles.termineTextBold}`}>{titelText}</p>
        {kursZeile(paket.kurs1)}
        {kursZeile(paket.kurs2)}
        <p className={styles.termineText}>
          Paketpreis: {effektivPreis}€{quereinstiegHinweis(paket.kurs1, paket.kurs2)}
        </p>
      </div>
      {!ausgebucht && <i className={`ti ti-arrow-right ${styles.termineArrow}`} />}
    </div>
  )
}

// Karten (10er-/Kombikarten): Kursart im Buchungstool -> Kürzel im Karten-Skript
const KARTEN_KUERZEL = { 'somatic-yoga': ['SOYO'], 'koerpermitte-beckenboden': ['KM_2027_01', 'KM_2027_04'] }
const KARTEN_API = 'https://script.google.com/macros/s/AKfycbx5f_l-6ESAvyYVLWuBByBUVqjLrV17PfwLwDUz6gxSlZcjMfCrB7xi2Fcnd5KzH6mB/exec'
const KARTEN_SEITE = 'https://wunderwerk-frau-kurskarten.netlify.app/bestellen.html'

// Kurstypen, bei denen Kombi-Kacheln auf einer eigenen Ansicht stehen (?ansicht=kombi)
const KOMBI_EXTRA_SEITE = ['somatic-yoga']

// Kachel, die zur Kombi-Ansicht führt (bzw. zurück). Gleiches Fenster, kein Pop-up.
function AnsichtLink({ text, hinweis, ziel }) {
  return (
    <div
      className={styles.termineBox}
      onClick={() => { window.location.href = ziel }}
      role="button"
      tabIndex={0}
    >
      <i className={`ti ti-calendar-plus ${styles.termineIcon}`} />
      <div className={styles.termineTextGroup}>
        <p className={`${styles.termineText} ${styles.termineTextBold}`}>{text}</p>
        <p className={styles.termineText}>{hinweis}</p>
      </div>
      <i className={`ti ti-arrow-right ${styles.termineArrow}`} />
    </div>
  )
}

// Button unter jeder Kurs-Kachel (auch Kombi- und PLUS-Kacheln): online dabei sein
// (Anmeldung wie jede andere, auf den Online-Partnerkurs bzw. beide Online-Partner)
function OnlineBox({ spotsLeft, selected, onSelect, zusatz }) {
  const voll = spotsLeft !== null && spotsLeft <= 0
  const status = voll
    ? 'Online ausgebucht'
    : spotsLeft !== null ? `noch ${spotsLeft} ${spotsLeft === 1 ? 'Online-Platz' : 'Online-Plätze'} frei` : 'online möglich'
  return (
    <div
      className={`${styles.termineBox}${selected ? ' ' + styles.termineBoxSelected : ''}${voll ? ' ' + styles.termineBoxDisabled : ''}`}
      onClick={() => { if (!voll) onSelect() }}
      role="button"
      tabIndex={voll ? -1 : 0}
    >
      <i className={`ti ti-device-laptop ${styles.termineIcon}`} />
      <div className={styles.termineTextGroup}>
        <p className={`${styles.termineText} ${styles.termineTextBold}`}>Ich möchte online dabei sein</p>
        <p className={styles.termineText}>{zusatz ? `${zusatz} · ${status}` : status}</p>
      </div>
      {!voll && <i className={`ti ti-arrow-right ${styles.termineArrow}`} />}
    </div>
  )
}

// Zusätzliche Kachel je Karten-Angebot. Blockiert keine normale Anmeldung.
function KartenBox({ angebot }) {
  const voll = angebot.voll
  const status = voll
    ? 'Ausverkauft'
    : angebot.max > 0 ? `Noch ${Math.max(0, angebot.max - angebot.vergeben)} verfügbar` : 'Verfügbar'
  return (
    <div
      className={`${styles.termineBox}${voll ? ' ' + styles.termineBoxDisabled : ''}`}
      onClick={() => { if (!voll) window.location.href = `${KARTEN_SEITE}?a=${encodeURIComponent(angebot.id)}` }}
      role="button"
      tabIndex={voll ? -1 : 0}
    >
      <i className={`ti ti-ticket ${styles.termineIcon}`} />
      <div className={styles.termineTextGroup}>
        <p className={styles.termineLabel}>Flexibel · Karte</p>
        <p className={`${styles.termineText} ${styles.termineTextBold}`}>{angebot.name}</p>
        <p className={styles.termineText}>
          {status} · Du entscheidest Termin für Termin, ob Du vor Ort oder online dabei bist.
        </p>
      </div>
      {!voll && <i className={`ti ti-arrow-right ${styles.termineArrow}`} />}
    </div>
  )
}

function ExtraFields({ courseTypeSlug, values, onChange }) {
  if (courseTypeSlug === 'schwangerfit') {
    return (
      <div className={styles.section}>
        <h3>Schwangerfit</h3>
        <div className={styles.checkboxGroup}>
          <input
            type="checkbox"
            id="sportverbot"
            required
            checked={values.sportverbot || false}
            onChange={(e) => onChange('sportverbot', e.target.checked)}
          />
          <label htmlFor="sportverbot">Ich habe kein Sportverbot *</label>
        </div>
        <div className={`${styles.row} ${styles.rowFull}`}>
          <div className={styles.group}>
            <label>Entbindungstermin (ET) *</label>
            <input type="date" required value={values.et || ''} onChange={(e) => onChange('et', e.target.value)} />
          </div>
        </div>
        <div className={`${styles.row} ${styles.rowFull}`}>
          <div className={styles.group}>
            <label>Notfallkontakt - Name *</label>
            <input type="text" required value={values.notfallName || ''} onChange={(e) => onChange('notfallName', e.target.value)} />
          </div>
        </div>
        <div className={`${styles.row} ${styles.rowFull}`}>
          <div className={styles.group}>
            <label>Notfallkontakt - Telefon *</label>
            <input type="tel" required value={values.notfallTel || ''} onChange={(e) => onChange('notfallTel', e.target.value)} />
          </div>
        </div>
      </div>
    )
  }

  if (courseTypeSlug === 'somatic-yoga') {
    return (
      <div className={styles.section}>
        <h3>Somatic Yoga</h3>
        <div className={styles.checkboxGroup}>
          <input
            type="checkbox"
            id="yoga-therapie"
            required
            checked={values.yogaTherapie || false}
            onChange={(e) => onChange('yogaTherapie', e.target.checked)}
          />
          <label htmlFor="yoga-therapie">Mir ist bewusst, dass diese Kurse keine Therapie ersetzen *</label>
        </div>
        <div className={styles.checkboxGroup}>
          <input
            type="checkbox"
            id="yoga-raum"
            required
            checked={values.yogaRaum || false}
            onChange={(e) => onChange('yogaRaum', e.target.checked)}
          />
          <label htmlFor="yoga-raum">Ich respektiere den Raum anderer Kursteilnehmerinnen *</label>
        </div>
      </div>
    )
  }

  if (courseTypeSlug === 'koerpermitte-beckenboden') {
    return (
      <div className={styles.section}>
        <h3>Körpermitte & Beckenboden</h3>
        <div className={styles.checkboxGroup}>
          <input
            type="checkbox"
            id="koerpergrenzen"
            required
            checked={values.koerpergrenzen || false}
            onChange={(e) => onChange('koerpergrenzen', e.target.checked)}
          />
          <label htmlFor="koerpergrenzen">Ich höre gut auf meinen Körper und respektiere meine eigenen Grenzen *</label>
        </div>
        <div className={`${styles.row} ${styles.rowFull}`}>
          <div className={styles.group}>
            <label>Geburtstermin - falls zutreffend</label>
            <input type="date" value={values.et || ''} onChange={(e) => onChange('et', e.target.value)} />
          </div>
        </div>
        <div className={styles.infoBox}>
          <p style={{ margin: '0 0 10px' }}>
            Dieser Kurs steht allen Frauen offen, unabhängig vom Alter oder Mutter-Sein. 🌿
          </p>
          <p style={{ margin: 0 }}>
            💕 Liebe Mütter: Die Entbindung sollte mindestens <strong>6</strong>, besser <strong>8</strong> Wochen
            zurückliegen.
          </p>
        </div>
      </div>
    )
  }

  return null
}

// Wird bei JEDER Einzelkurs-Auswahl angezeigt (egal ob Kombi-Kurs-Kachel auf
// einer "fremden" Seite, z.B. "PLUS Körpermitte & Beckenboden", oder ein ganz
// normaler Kurs derselben Kursart wie z.B. ein zweiter Schwangerfit-Termin an
// einem anderen Wochentag) - siehe zeigeKombiWunsch in Booking(). Ursprünglich
// nur für kursart-übergreifende Kombis gedacht, aber die Angabe "ich bin
// schon anderswo angemeldet" ist genauso gültig für zwei Kurse DERSELBEN Art
// (z.B. schon donnerstags Schwangerfit, jetzt zusätzlich montags) - deshalb
// bewusst nicht mehr auf unterschiedliche Kursarten eingeschränkt.
// Bewusst als eigene, klar beschriftete Sektion GANZ OBEN im Formular (vor
// "Deine Angaben") statt versteckt in den kursart-spezifischen Feldern, damit
// sofort klar ist, dass es hier um eine Zusatzbuchung zu einem bereits
// laufenden Kurs geht.
function KombiWunschSection({ values, onChange, kombiWunschPreis, normalPreis }) {
  return (
    <div style={{ margin: '18px 0 8px' }}>
      <h3>Zusätzliche Buchung zu gleichzeitig laufendem Kurs</h3>
      <div className={styles.checkboxGroup}>
        <input
          type="checkbox"
          id="kombiWunsch"
          checked={values.kombiWunsch || false}
          onChange={(e) => onChange('kombiWunsch', e.target.checked)}
        />
        <label htmlFor="kombiWunsch">
          Ich bin zu einem anderen Kurs bei Wunderwerk Frau angemeldet, der im <strong>gleichen Zeitraum</strong> läuft.
        </label>
      </div>
      {values.kombiWunsch && (
        <div className={styles.infoBox}>
          Wie schön! 💕 Der Preis für den zusätzlichen Kurs ist <strong>{kombiWunschPreis}€</strong> (10 € Rabatt
          auf den Originalpreis, weil Du zwei Kurse gleichzeitig besuchst). Warte mit der Überweisung bitte auf meine Bestätigungsmail. 🌿 Vielen Dank, dass
          Du dabei bist!
        </div>
      )}
    </div>
  )
}

// Gutschein-Angabe: unabhängig von Kurs/Kombi-Wunsch verfügbar. Bei
// Ankreuzen erscheinen Betragsfeld + Foto-Upload sowie Karos Hinweistext
// mit Überweisungsanleitung. Das Foto landet direkt in der Buchung
// (Supabase Storage), keine zusätzliche Mail von der Teilnehmerin nötig.
// Rabattcode (optional). Geprüft wird beim Verlassen des Feldes oder per
// Knopf; ein ungültiger Code verhindert die Buchung nie.
function RabattcodeSection({ wert, onChange, onPruefen, pruefend, ergebnis, rechnung }) {
  let hinweis = null
  if (ergebnis && !ergebnis.gueltig) {
    hinweis = ergebnis.status === 'fehler'
      ? 'Der Code konnte gerade nicht geprüft werden. Du kannst trotzdem buchen, ich prüfe ihn dann von Hand.'
      : RABATT_HINWEISE[ergebnis.status] || RABATT_HINWEISE.unbekannt
  } else if (ergebnis?.gueltig && rechnung) {
    hinweis = rechnung.codeAngewendet
      ? `Dein Code gilt: ${Number(ergebnis.prozent).toLocaleString('de-DE')} % Rabatt. Dein Preis: €${rechnung.preis}.`
      : 'Dein Code gilt, aber Dein Kombi- bzw. Paketpreis ist schon günstiger. Es bleibt beim günstigeren Preis, beides zusammen geht leider nicht.'
  }
  return (
    <div className={styles.section}>
      <h3>Rabattcode (optional)</h3>
      <div className={styles.row}>
        <div className={styles.group}>
          <input
            type="text"
            maxLength={40}
            autoCapitalize="characters"
            autoComplete="off"
            value={wert}
            onChange={(e) => onChange(e.target.value)}
            onBlur={() => { if (wert.trim()) onPruefen() }}
          />
        </div>
        <div className={styles.group}>
          <button type="button" onClick={onPruefen} disabled={pruefend || !wert.trim()}>
            {pruefend ? 'Wird geprüft …' : 'Code prüfen'}
          </button>
        </div>
      </div>
      {hinweis && <p className={styles.termineText}>{hinweis}</p>}
    </div>
  )
}

function GutscheinSection({ values, onChange, foto, onFotoChange, kursbetrag }) {
  return (
    <div className={styles.section}>
      <h3>Gutschein</h3>
      <div className={styles.checkboxGroup}>
        <input
          type="checkbox"
          id="hatGutschein"
          checked={values.hatGutschein || false}
          onChange={(e) => onChange('hatGutschein', e.target.checked)}
        />
        <label htmlFor="hatGutschein">Ich habe einen Gutschein</label>
      </div>
      {values.hatGutschein && (
        <>
          <div className={`${styles.row} ${styles.rowFull}`}>
            <div className={styles.group}>
              <label>Gutscheinbetrag (€) *</label>
              <input
                type="number"
                min="0"
                step="0.01"
                required
                value={values.gutscheinBetrag || ''}
                onChange={(e) => onChange('gutscheinBetrag', e.target.value)}
              />
            </div>
          </div>
          <div className={`${styles.row} ${styles.rowFull}`}>
            <div className={styles.group}>
              <label>Foto vom Gutschein *</label>
              <input
                type="file"
                accept="image/*"
                required={!foto}
                onChange={(e) => onFotoChange(e.target.files?.[0] || null)}
              />
            </div>
          </div>
          <div className={styles.infoBox}>
            Es ist schön, dass Du Deinen Gutschein umsetzen möchtest! 💕 Bitte überweise den{' '}
            {kursbetrag != null ? <strong>{kursbetrag}€</strong> : 'Kursbetrag'} abzüglich des Gutscheinbetrages
            schnellstmöglich. Vermerke zusätzlich "Gutschein" in der Überweisung. Das Original bring bitte zum
            Kursstart mit. 🌿
          </div>
        </>
      )}
    </div>
  )
}

const initialGeneral = {
  vorname: '', nachname: '', email: '', telefon: '', strasse: '', plz: '', ort: '',
  dsgvo: false, agb: false, antirassismus: false,
}

const initialGutschein = { hatGutschein: false, gutscheinBetrag: '' }

export default function Booking() {
  const { courseTypeSlug } = useParams()
  const courseType = getCourseTypeBySlug(courseTypeSlug)
  // Vorab-Link: /kurse/<kursart>?kurs=<kurs-id> zeigt genau diesen Kurs
  // (plus seine Online-Variante), auch wenn er noch nicht "Auf Website zeigen" hat.
  // Die Kurs-ID ist eine zufällige UUID und damit nicht erratbar.
  const [searchParams] = useSearchParams()
  const vorabParam = searchParams.get('kurs') || ''
  const kombiAnsicht = searchParams.get('ansicht') === 'kombi'
  const vorabKursId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(vorabParam) ? vorabParam : ''

  const [courses, setCourses] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [pakete, setPakete] = useState([])
  const [bookingCounts, setBookingCounts] = useState({})
  const [partnerMap, setPartnerMap] = useState({})
  const [onlineMap, setOnlineMap] = useState({})
  const [kalenderKursIds, setKalenderKursIds] = useState([])
  const [kalenderNur, setKalenderNur] = useState(false)
  const [partnerSel, setPartnerSel] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [selectedPaketId, setSelectedPaketId] = useState('')
  const [general, setGeneral] = useState(initialGeneral)
  const [agbOffen, setAgbOffen] = useState(false)
  const [extra, setExtra] = useState({})
  const [gutschein, setGutschein] = useState(initialGutschein)
  const [gutscheinFoto, setGutscheinFoto] = useState(null)
  const [submitting, setSubmitting] = useState(false)
  // Rabattcode: Eingabe + Ergebnis der Prüfung durch die Datenbank
  // (rabattcode_pruefen). Das Ergebnis gilt nur für genau die Kombination
  // aus Code, Kurs(en) und E-Mail, für die geprüft wurde (pruefSchluessel).
  // Beim Absenden prüft der Server ohnehin noch einmal selbst.
  const [rabattEingabe, setRabattEingabe] = useState('')
  const [rabattErgebnis, setRabattErgebnis] = useState(null) // { schluessel, gueltig, prozent, status }
  const [rabattPruefend, setRabattPruefend] = useState(false)
  const [submitError, setSubmitError] = useState(null)
  const [submitted, setSubmitted] = useState(false)
  // Karten-Verfügbarkeit (null = unbekannt oder keine Karte für diese Kursart)
  const [kartenAngebote, setKartenAngebote] = useState([])
  useEffect(() => {
    const kuerzel = KARTEN_KUERZEL[courseTypeSlug]
    if (!kuerzel) return
    let abgebrochen = false
    fetch(KARTEN_API, { method: 'POST', body: JSON.stringify({ aktion: 'info' }) })
      .then((r) => r.json())
      .then((d) => {
        // Je festem Angebot für diesen Kurs eine Kachel
        const angebote = (d.angebote || []).filter((x) => (x.gilt || []).some((g) => kuerzel.includes(g)))
        if (!abgebrochen) setKartenAngebote(angebote)
      })
      .catch(() => {})
    return () => { abgebrochen = true }
  }, [courseTypeSlug])

  // Meldet die tatsächliche Seitenhöhe an ein einbettendes iFrame auf der
  // Homepage, damit dieses sich automatisch anpasst (die Buchungsseite
  // wird länger, sobald ein Kurs ausgewählt ist oder ein Fehler
  // erscheint - ein fest eingestelltes iFrame würde sonst abschneiden
  // oder unnötig scrollen).
  useEffect(() => {
    if (window.parent === window) return // nicht eingebettet, kein iFrame vorhanden
    function sendeHoehe() {
      window.parent.postMessage(
        { type: 'bbb-booking-resize', height: document.documentElement.scrollHeight },
        '*'
      )
    }
    sendeHoehe()
    const observer = new ResizeObserver(sendeHoehe)
    observer.observe(document.documentElement)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!courseType) return
    let active = true
    setLoading(true)
    if (vorabKursId) {
      ;(async () => {
        const { data: kurs, error } = await supabase.from('kurse').select('*').eq('id', vorabKursId).maybeSingle()
        if (!active) return
        if (error || !kurs) {
          setLoadError(error ? error.message : 'Kurs nicht gefunden')
          setLoading(false)
          return
        }
        let liste = [kurs]
        if (kurs.online_partner_id) {
          const { data: partner } = await supabase.from('kurse').select('*').eq('id', kurs.online_partner_id).maybeSingle()
          if (!active) return
          if (partner) liste.push(partner)
        }
        setCourses(liste)
        setSelectedId(kurs.id)
        setLoading(false)
      })()
      return () => { active = false }
    }
    supabase
      .from('kurse')
      .select('*')
      .or(`course_type.eq.${courseTypeSlug},zusatz_course_types.cs.{${courseTypeSlug}}`)
      .eq('sichtbar_auf_website', true)
      .order('created_at', { ascending: true })
      .then(({ data, error }) => {
        if (!active) return
        if (error) setLoadError(error.message)
        else setCourses((data || []).filter((c) => !kursBeendet(c)))
        setLoading(false)
      })
    return () => { active = false }
  }, [courseTypeSlug, courseType, vorabKursId])

  // Kombi-Pakete laden, die diese Kursseite betreffen (einer der beiden
  // gebündelten Kurse gehört zu diesem Kurstyp). Da kurs_id_1/kurs_id_2 auf
  // beliebige, unabhängige Kurse verweisen können (auch auf einen anderen
  // Kurstyp als diese Seite), werden die referenzierten Kurse separat
  // nachgeladen statt sich auf die oben geladene `courses`-Liste zu verlassen.
  useEffect(() => {
    if (!courseTypeSlug) return
    if (vorabKursId) { setPakete([]); return }
    let active = true
    supabase
      .from('kurs_pakete')
      .select('*')
      .eq('sichtbar_auf_website', true)
      .then(async ({ data: paketeData, error }) => {
        if (!active) return
        if (error || !paketeData || paketeData.length === 0) {
          setPakete([])
          return
        }
        const kursIds = [...new Set(paketeData.flatMap((p) => [p.kurs_id_1, p.kurs_id_2]))]
        const { data: kurseData } = await supabase.from('kurse').select('*').in('id', kursIds)
        if (!active) return
        const kursMap = {}
        ;(kurseData || []).forEach((k) => { kursMap[k.id] = k })
        const angereichert = paketeData
          .map((p) => ({ ...p, kurs1: kursMap[p.kurs_id_1], kurs2: kursMap[p.kurs_id_2] }))
          .filter(
            (p) =>
              p.kurs1 &&
              p.kurs2 &&
              !kursBeendet(p.kurs1) &&
              !kursBeendet(p.kurs2) &&
              (p.kurs1.course_type === courseTypeSlug || p.kurs2.course_type === courseTypeSlug)
          )
        setPakete(angereichert)
      })
    return () => { active = false }
  }, [courseTypeSlug, vorabKursId])

  // Belegungszahlen laden, um "noch X Plätze frei" / "Vor Ort ausgebucht" auf
  // den Termin- und Paket-Kacheln anzuzeigen. Bei Kombi-Paketen zählt der
  // jeweils knappere der beiden zugrundeliegenden Kurse.
  //
  // WICHTIG: Läuft über die RPC-Funktion "kurs_belegung" (siehe Migration
  // kurs_belegung_oeffentlich_lesbar), NICHT über ein direktes SELECT auf
  // "buchungen" - die Tabelle ist per RLS bewusst nur für authenticated
  // lesbar (Datenschutz: Namen/Kontaktdaten der Teilnehmerinnen), ein anonymer
  // Website-Besuch bekäme sonst immer eine leere Liste zurück und spotsLeft
  // entspräche fälschlich immer der vollen Maximalzahl (der Bug, den Karo am
  // 15.09. gemeldet hat). Die RPC-Funktion gibt ausschließlich kurs_id +
  // Anzahl zurück, keine persönlichen Daten.
  useEffect(() => {
    let active = true
    supabase
      .rpc('kurs_belegung')
      .then(({ data, error }) => {
        if (!active) return
        if (error) {
          console.error('Belegungszahlen konnten nicht geladen werden:', error.message)
          return
        }
        const counts = {}
        ;(data || []).forEach((row) => { counts[row.kurs_id] = row.anzahl_buchungen })
        setBookingCounts(counts)
      })
    return () => { active = false }
  }, [])

  // Online-Partnerkurse nachladen (für den Button "online dabei sein"): von den
  // Kursen dieser Seite UND von den Kombi-Partnerkursen (z.B. Mamafit Freitags),
  // damit es auch unter jeder Kombi-Kachel die Online-Variante gibt.
  useEffect(() => {
    const ids = [...new Set([...courses, ...Object.values(partnerMap)].filter((c) => !c.ist_online && c.online_partner_id).map((c) => c.online_partner_id))]
    if (vorabKursId || ids.length === 0) { setOnlineMap({}); return }
    let active = true
    supabase.from('kurse').select('*').in('id', ids).then(({ data }) => {
      if (!active) return
      const map = {}
      ;(data || []).forEach((k) => { map[k.id] = k })
      setOnlineMap(map)
    })
    return () => { active = false }
  }, [courses, partnerMap, vorabKursId])

  // Partnerkurse von Kombikursen (z.B. Mamafit zu einem Körpermitte-Kurs)
  // nachladen - sie liegen nicht zwingend in der oben geladenen Liste.
  useEffect(() => {
    const ids = [...new Set(courses.flatMap((c) => manuellePartnerIds(c)))]
    let active = true
    Promise.all([
      supabase.from('kurse').select('*').eq('sichtbar_auf_website', true).in('course_type', ALLE_KOMBI_TYPEN),
      ids.length > 0 ? supabase.from('kurse').select('*').in('id', ids) : Promise.resolve({ data: [] }),
    ]).then(([auto, manuell]) => {
      if (!active) return
      const map = {}
      ;[...(auto.data || []), ...(manuell.data || [])].forEach((k) => { map[k.id] = k })
      setPartnerMap(map)
    })
    return () => { active = false }
  }, [courses])

  // Partner = manuell gesetzte + automatisch gefundene (laut KOMBI_REGELN, sichtbar,
  // noch nicht beendet, läuft zeitgleich).
  const heuteISO = new Date().toISOString().slice(0, 10)
  const partnerIdsVon = (c) => {
    if (!c) return []
    const auto = Object.values(partnerMap)
      .filter(
        (p) =>
          p.id !== c.id &&
          p.sichtbar_auf_website &&
          (KOMBI_REGELN[c.course_type] || []).includes(p.course_type) &&
          (p.end_datum || p.start_datum) >= heuteISO &&
          laeuftZeitgleich(c, p)
      )
      .sort((x, y) => (x.start_datum || '').localeCompare(y.start_datum || ''))
      .map((p) => p.id)
    return [...new Set([...manuellePartnerIds(c), ...auto])]
  }
  const partnerListeVon = (c) => partnerIdsVon(c).map((id) => partnerMap[id]).filter(Boolean)
  // Kachel wählen/abwählen; partnerId '' = nur dieser Kurs, sonst Kombi mit diesem Partnerkurs.
  function waehleKurs(id, partnerId) {
    if (selectedId === id && partnerSel === partnerId) setSelectedId('')
    else { setSelectedId(id); setPartnerSel(partnerId) }
    setSelectedPaketId('')
  }
  const istKombiKurs = (c) => Boolean(c) && ((c.zusatz_course_types || []).length > 0 || partnerIdsVon(c).length > 0)

  const selectedCourse = courses.find((c) => c.id === selectedId) || onlineMap[selectedId]
  // Bei einem Kurs mit Partnerkurs gibt es zwei Kacheln: "nur dieser Kurs" (Einzelpreis)
  // und die Kombi mit Partnerkurs. soloModus merkt sich, welche gewählt ist.
  const istSolo = !partnerSel && partnerListeVon(selectedCourse).length > 0
  // Online-Kombi: Online-Partner des Kurses + Online-Partner des Kombi-Partnerkurses
  // (beide nicht "sichtbar", daher nicht in partnerMap, sondern in onlineMap).
  const selectedPartner = partnerSel
    ? partnerListeVon(selectedCourse).find((x) => x.id === partnerSel) || (onlineMap[selectedId] && onlineMap[partnerSel]) || null
    : null
  const selectedPaket = pakete.find((p) => p.id === selectedPaketId)

  // Effektiver (ggf. rabattierter und/oder reduzierter) Preis für die aktuelle
  // Auswahl - wird für Anzeige UND die verschickte Bestätigungsmail verwendet,
  // damit beide übereinstimmen (siehe pricing.js: effektiverGrundpreis,
  // reduzierterPreis).
  const grundpreisKurs = selectedCourse ? (istSolo ? einzelPreis(selectedCourse) : selectedPartner ? kombiPreis(selectedCourse, selectedPartner) : effektiverGrundpreis(selectedCourse)) : null
  const effektivPreisKurs = selectedCourse ? reduzierterPreis(grundpreisKurs, selectedCourse, selectedPartner) : null
  const rabattiertKurs = selectedCourse && !istSolo && !selectedPartner ? grundpreisKurs < Number(selectedCourse.preis) : false
  const effektivPreisPaket = selectedPaket
    ? reduzierterPreis(selectedPaket.preis, selectedPaket.kurs1, selectedPaket.kurs2)
    : null

  // Die Kombi-Wunsch-Option ("ich bin schon bei einem laufenden Kurs
  // angemeldet") gilt für JEDE Einzelkurs-Auswahl - egal ob es sich um eine
  // Zusatzoption auf einer "fremden" Seite handelt (z.B. "PLUS Körpermitte &
  // Beckenboden" auf der Donnerstags-Seite) oder um einen ganz normalen Kurs
  // derselben Kursart (z.B. ein zweiter Schwangerfit-Termin an einem anderen
  // Wochentag) - siehe KombiWunschSection oben. Gilt NICHT für Kurs-Pakete
  // (selectedPaket), die sind als EINE gemeinsame Neu-Buchung zweier Kurse
  // schon ihr eigener Mechanismus.
  // Bei Kombikursen (Kurs mit Partnerkurs oder Zusatz-Kursart) ist der Kombi-Preis
  // schon im Kurspreis enthalten - dort wird der Hinweis gar nicht angezeigt.
  const zeigeKombiWunsch = Boolean(selectedCourse) && (istSolo || !istKombiKurs(selectedCourse))

  // Kombi-Wunsch-Preis: pauschal 10 € Rabatt (wie beim Kombikurs) auf den ohnehin angezeigten Preis des
  // PLUS-Kurses, aufgerundet auf den vollen Euro - NICHT auf den bereits
  // laufenden Kurs, den bekommt die Teilnehmerin ja schon zum normalen Preis.
  // Anders als beim "echten" Kombi-Paket (zwei gleichzeitig gebuchte Kurse)
  // ist hier sofort ein fester Preis bekannt, ohne Datenbank-Abfrage - die
  // Bestätigung, ob die Teilnehmerin tatsächlich im anderen Kurs angemeldet
  // ist, passiert serverseitig beim Mailversand (send-booking-emails.mjs).
  const kombiWunschPreis = zeigeKombiWunsch ? Math.max(0, Math.ceil(effektivPreisKurs) - 10) : null

  // Rabattcode: für welche Kurse wird geprüft, und welcher Preis ergibt sich?
  // Gleiche Rechnung wie auf dem Server (send-booking-emails.mjs, pricing.js).
  const rabattKursIds = selectedPaket
    ? [selectedPaket.kurs1.id, selectedPaket.kurs2.id]
    : selectedCourse
      ? (selectedPartner ? [selectedCourse.id, selectedPartner.id] : [selectedCourse.id])
      : []
  const pruefSchluessel = `${rabattEingabe.trim().toUpperCase()}|${rabattKursIds.join(',')}|${general.email.trim().toLowerCase()}`
  const rabattAktuell = rabattErgebnis && rabattErgebnis.schluessel === pruefSchluessel ? rabattErgebnis : null
  let rabattRechnung = null
  if (rabattAktuell?.gueltig) {
    if (selectedPaket) {
      rabattRechnung = rabattAnwenden({ preisOhneCode: effektivPreisPaket, basisFuerCode: codeBasisPaket(selectedPaket.kurs1, selectedPaket.kurs2), prozent: rabattAktuell.prozent })
    } else if (selectedCourse && selectedPartner) {
      rabattRechnung = rabattAnwenden({ preisOhneCode: effektivPreisKurs, basisFuerCode: codeBasisKombi(selectedCourse, selectedPartner), prozent: rabattAktuell.prozent })
    } else if (selectedCourse) {
      const ohne = zeigeKombiWunsch && extra.kombiWunsch ? kombiWunschPreis : effektivPreisKurs
      rabattRechnung = rabattAnwenden({ preisOhneCode: ohne, basisFuerCode: codeBasisEinzel(selectedCourse, istSolo), prozent: rabattAktuell.prozent })
    }
  }

  async function rabattPruefen() {
    const code = rabattEingabe.trim()
    if (!code || rabattKursIds.length === 0) { setRabattErgebnis(null); return }
    const schluessel = pruefSchluessel
    setRabattPruefend(true)
    const { data, error } = await supabase.rpc('rabattcode_pruefen', {
      p_code: code.slice(0, 40),
      p_kurs_ids: rabattKursIds,
      p_email: general.email.trim(),
    })
    setRabattPruefend(false)
    if (error || !data) {
      setRabattErgebnis({ schluessel, gueltig: false, status: 'fehler' })
      return
    }
    setRabattErgebnis({ schluessel, gueltig: Boolean(data.gueltig), prozent: data.prozent ?? null, status: data.status || '' })
  }

  // Online-Kurse sollen in jeder Liste immer ganz unten stehen, hinter den
  // Präsenzterminen - Array.sort ist stabil, die sonstige Reihenfolge (nach
  // created_at aus der Datenbank-Abfrage) bleibt innerhalb der beiden
  // Gruppen (online/nicht online) also unverändert erhalten.
  function onlineZuletzt(a, b) {
    return (a.ist_online ? 1 : 0) - (b.ist_online ? 1 : 0)
  }

  // Hauptkurse (diese Seite ist ihr eigentlicher Kurstyp) und Kombi-Kurse
  // (dieser Kurstyp ist hier nur als Zusatzoption angehängt) getrennt
  // aufbereiten - je eine eigene Kachel mit passender Beschriftung.
  // Online-Kurse, die als Button unter ihrem Vor-Ort-Kurs erscheinen, bekommen keine eigene Kachel
  const onlineAlsButton = new Set(
    vorabKursId ? [] : courses.filter((c) => !c.ist_online && c.online_partner_id && onlineMap[c.online_partner_id]).map((c) => c.online_partner_id)
  )
  const primaerKurse = (vorabKursId ? courses : courses.filter((c) => c.course_type === courseTypeSlug && !onlineAlsButton.has(c.id))).sort(onlineZuletzt)
  // Ein Kurs, der mit einem Kurs dieser Seite per Partnerkurs verknüpft ist, wird
  // schon über dessen Kombi-Kachel angeboten - dann keine zweite "PLUS"-Kachel.
  const komboKurse = vorabKursId
    ? []
    : courses
        .filter((c) => c.course_type !== courseTypeSlug)
        .filter((c) => !primaerKurse.some((p) => partnerIdsVon(p).includes(c.id) || partnerIdsVon(c).includes(p.id)))
        .sort(onlineZuletzt)

  const kombiGetrennt = KOMBI_EXTRA_SEITE.includes(courseTypeSlug) && !vorabKursId
  const hatKombis = primaerKurse.some((c) => partnerListeVon(c).length > 0)

  function platzFrei(course) {
    if (!course.max_teilnehmerinnen) return null
    return course.max_teilnehmerinnen - (bookingCounts[course.id] || 0)
  }

  // Bei einem Kombikurs zählt der knappere der beiden Kurse - eine Anmeldung
  // belegt in beiden einen Platz.
  function spotsLeftFuer(course, partner) {
    const eigene = platzFrei(course)
    if (!partner) return eigene
    const beiPartner = platzFrei(partner)
    if (eigene === null) return beiPartner
    if (beiPartner === null) return eigene
    return Math.min(eigene, beiPartner)
  }

  // Ein Kombi-Paket ist so lange buchbar, wie in BEIDEN zugrundeliegenden
  // Kursen noch ein Platz frei ist - eine Anmeldung belegt ja in jedem der
  // beiden Kurse einen Platz.
  function spotsLeftFuerPaket(paket) {
    const links = spotsLeftFuer(paket.kurs1)
    const rechts = spotsLeftFuer(paket.kurs2)
    if (links === null && rechts === null) return null
    if (links === null) return rechts
    if (rechts === null) return links
    return Math.min(links, rechts)
  }

  if (!courseType) {
    return <div className={styles.container}>Unbekannter Kurstyp.</div>
  }

  // Auf dem Handy (v.a. mobiles Netz) kann eine einzelne Anfrage mal kurz
  // hängen bleiben - bevor wir der Nutzerin einen Fehler anzeigen, probieren
  // wir es nach einer kurzen Pause automatisch noch einmal. Fehler werden
  // zusätzlich geloggt und ihre Meldung wird der Nutzerin mit angezeigt,
  // damit ein evtl. wiederkehrendes Problem sich anhand eines Screenshots
  // genauer diagnostizieren lässt.
  // WICHTIG: kein .select() nach dem Insert - die Buchungsseite läuft mit dem
  // öffentlichen anon-Key, der (aus Datenschutzgründen) keine Buchungen
  // AUSLESEN darf. Mit .select() würde Postgres die neue Zeile nach dem
  // Einfügen zurückgeben wollen, das schlägt an der RLS-Regel fehl und die
  // ganze Anmeldung wird abgelehnt ("new row violates row-level security
  // policy for table buchungen") - obwohl der Insert an sich erlaubt ist.
  async function insertBuchungMitRetry(daten) {
    let { error } = await supabase.from('buchungen').insert(daten)
    if (error) {
      console.error('Buchung fehlgeschlagen, versuche erneut:', error)
      await new Promise((resolve) => setTimeout(resolve, 1200))
      ;({ error } = await supabase.from('buchungen').insert(daten))
      if (error) console.error('Buchung auch beim zweiten Versuch fehlgeschlagen:', error)
    }
    return { error }
  }

  function fehlermeldung(error) {
    return `Die Anmeldung konnte nicht gesendet werden. Bitte versuch es erneut. (${error?.message || 'unbekannter Fehler'})`
  }

  // Lädt das Gutschein-Foto in den öffentlichen "gutschein-fotos"-Storage-
  // Bucket hoch (läuft, wie die Buchung selbst, ohne Login mit dem
  // öffentlichen anon-Key) und gibt die öffentliche URL zurück - die landet
  // direkt in der Buchung, keine separate Mail mit Foto nötig.
  async function uploadGutscheinFoto(file) {
    const endung = (file.name.split('.').pop() || 'jpg').toLowerCase()
    const pfad = `${Date.now()}-${Math.random().toString(36).slice(2)}.${endung}`
    const { error } = await supabase.storage
      .from('gutschein-fotos')
      .upload(pfad, file, { contentType: file.type || 'image/jpeg' })
    if (error) return { error }
    const { data } = supabase.storage.from('gutschein-fotos').getPublicUrl(pfad)
    return { url: data.publicUrl }
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setSubmitting(true)
    setSubmitError(null)

    let gutscheinFotoUrl = null
    if (gutschein.hatGutschein) {
      if (!gutscheinFoto) {
        setSubmitting(false)
        setSubmitError('Bitte lade ein Foto vom Gutschein hoch.')
        return
      }
      const { url, error: fotoError } = await uploadGutscheinFoto(gutscheinFoto)
      if (fotoError) {
        setSubmitting(false)
        setSubmitError(`Das Gutschein-Foto konnte nicht hochgeladen werden. Bitte versuch es erneut. (${fotoError.message})`)
        return
      }
      gutscheinFotoUrl = url
    }

    // Die AGB-Zustimmung wird als Nachweis mit in "zusatzfelder" gespeichert
    // (JSON-Spalte, keine neue Datenbank-Spalte nötig).
    const basisZusatzfelder = zeigeKombiWunsch && extra.kombiWunsch
      ? { ...extra, kombiPreisGeschaetzt: kombiWunschPreis ?? null }
      : { ...extra, kombiWunsch: false }

    const basisDaten = {
      vorname: general.vorname,
      nachname: general.nachname,
      email: general.email,
      telefon: general.telefon,
      strasse: general.strasse,
      plz: general.plz,
      ort: general.ort,
      dsgvo_akzeptiert: general.dsgvo,
      antirassismus_akzeptiert: general.antirassismus,
      zusatzfelder: { ...basisZusatzfelder, agbAkzeptiert: general.agb },
      hat_gutschein: gutschein.hatGutschein,
      gutschein_betrag: gutschein.hatGutschein ? Number(gutschein.gutscheinBetrag) : null,
      gutschein_foto_url: gutscheinFotoUrl,
      // Nur die Eingabe - ob der Code gilt, entscheidet die Datenbank
      // (Trigger buchungen_rabatt_pruefen), den Betrag der Server.
      rabatt_code_eingabe: rabattEingabe.trim().slice(0, 40) || null,
    }

    // Für die Admin-Mail (send-booking-emails.mjs) - dort liegt kein Zugriff
    // auf `basisDaten`/`gutscheinFotoUrl` vor, deshalb separat mitgeschickt.
    const gutscheinFuerMail = gutschein.hatGutschein
      ? { betrag: Number(gutschein.gutscheinBetrag), fotoUrl: gutscheinFotoUrl }
      : null

    // Ein Kombi-Paket erzeugt EINE Anmeldung, landet aber technisch als
    // zwei verknüpfte Zeilen in "buchungen" (eine pro zugrundeliegendem
    // Kurs) - dadurch taucht die Teilnehmerin ganz normal in beiden
    // Kurs-Teilnehmerinnenlisten im Adminbereich auf. Beide Zeilen werden in
    // EINEM Insert-Aufruf geschrieben, damit Postgres sie als eine
    // Transaktion behandelt: schlägt eine der beiden Zeilen fehl (z.B. weil
    // der Kurs inzwischen gelöscht wurde), wird auch die andere gar nicht
    // erst gespeichert - es kann also keine "halbe" Kombi-Buchung entstehen
    // (vorher: zwei einzelne Inserts + manuelles Aufräumen per Delete, was
    // am anon-Key ohnehin an der RLS-Regel gescheitert wäre).
    if (selectedPaket) {
      const { error } = await insertBuchungMitRetry([
        { ...basisDaten, kurs_id: selectedPaket.kurs1.id, paket_id: selectedPaket.id },
        { ...basisDaten, kurs_id: selectedPaket.kurs2.id, paket_id: selectedPaket.id },
      ])

      if (error) {
        setSubmitting(false)
        setSubmitError(fehlermeldung(error))
        return
      }

      setSubmitting(false)
      setKalenderKursIds([selectedPaket.kurs1.id, selectedPaket.kurs2.id])
      setSubmitted(true)

      fetch('/.netlify/functions/send-booking-emails', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          buchung: { ...general, zusatzfelder: extra },
          paket: { name: selectedPaket.name, preis: effektivPreisPaket, kurse: [selectedPaket.kurs1, selectedPaket.kurs2] },
          gutschein: gutscheinFuerMail,
        }),
      }).catch(() => {})
      return
    }

    // Kombikurs mit Partnerkurs (z.B. Körpermitte + Mamafit): EINE Anmeldung,
    // technisch zwei verknüpfte Zeilen (je eine pro Kurs) in EINEM Insert -
    // so belegt sie in beiden Kursen einen Platz und steht in beiden
    // Teilnehmerinnenlisten. Verknüpfung über zusatzfelder.kombiGruppe.
    if (selectedPartner) {
      const kombiGruppe = crypto.randomUUID()
      const zf = { ...basisDaten.zusatzfelder, kombiGruppe }
      const { error } = await insertBuchungMitRetry([
        { ...basisDaten, zusatzfelder: zf, kurs_id: selectedCourse.id },
        { ...basisDaten, zusatzfelder: zf, kurs_id: selectedPartner.id },
      ])
      setSubmitting(false)
      if (error) {
        setSubmitError(fehlermeldung(error))
        return
      }
      setKalenderKursIds([selectedCourse.id, selectedPartner.id])
      setSubmitted(true)
      fetch('/.netlify/functions/send-booking-emails', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          buchung: { ...general, zusatzfelder: zf },
          paket: {
            name: `${selectedCourse.name} + ${selectedPartner.name}`,
            bezeichnung: 'Kombikurs',
            preis: effektivPreisKurs,
            kurse: [selectedCourse, selectedPartner],
          },
          gutschein: gutscheinFuerMail,
        }),
      }).catch(() => {})
      return
    }

    const { error } = await insertBuchungMitRetry({ ...basisDaten, kurs_id: selectedCourse.id })

    setSubmitting(false)
    if (error) {
      setSubmitError(fehlermeldung(error))
      return
    }
    setKalenderKursIds([selectedCourse.id])
    setKalenderNur(true)
    setSubmitted(true)

    // E-Mails verschicken (Bestätigung an Teilnehmerin + Benachrichtigung an Karo).
    // Ein Fehler hier soll die bereits erfolgreiche Anmeldung nicht mehr beeinflussen.
    fetch('/.netlify/functions/send-booking-emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        buchung: { ...general, zusatzfelder: basisDaten.zusatzfelder },
        kurs: { ...selectedCourse, preis: effektivPreisKurs },
        gutschein: gutscheinFuerMail,
      }),
    }).catch(() => {})
  }

  if (submitted) {
    return (
      <div className={styles.container}>
        <div className={styles.details}>
          <h3>Vielen Dank für Deine Anmeldung!</h3>
          <p>Du erhältst in Kürze eine Bestätigungsemail.</p>
          {kalenderKursIds.length > 0 && (() => {
            const kalenderUrl = `${window.location.origin}/.netlify/functions/kalender-feed?${kalenderKursIds.map((id) => `kurs=${id}`).join('&')}${kalenderNur ? '&nur=1' : ''}`
            const kalenderWebcal = kalenderUrl.replace(/^https?:/, 'webcal:')
            return (
              <div style={{ marginTop: 18 }}>
                <p><strong>Deine Kurstermine im Kalender</strong></p>
                <p>
                  <a href={kalenderWebcal} target="_top">Kurstermine im Kalender abonnieren</a>
                </p>
                <p style={{ fontSize: 13 }}>
                  Die Termine aktualisieren sich automatisch, falls sich etwas ändert. Bei Google Kalender: Link
                  kopieren und unter "Weitere Kalender" – "Per URL" einfügen:
                  <br />
                  <span style={{ wordBreak: 'break-all' }}>{kalenderUrl}</span>
                </p>
              </div>
            )
          })()}
        </div>
      </div>
    )
  }

  // Wird direkt nach der jeweils ausgewählten Kachel eingefügt (siehe
  // primaerKurse/komboKurse/pakete weiter unten) statt gesammelt erst nach
  // ALLEN Kacheln - sonst muss man nach der Auswahl (besonders am Handy)
  // erst an allen weiteren Kacheln vorbeiscrollen, bis das Anmeldeformular
  // auftaucht, und es wirkt so, als sei beim Antippen nichts passiert oder
  // der Kurs gar nicht mehr buchbar.
  const anmeldeFormular = (selectedCourse || selectedPaket) && (
    <>
      <div className={styles.details}>
        <h3>{selectedPaket ? selectedPaket.name : selectedCourse.name}</h3>
        {selectedPaket ? (
          <>
            {[selectedPaket.kurs1, selectedPaket.kurs2].map((k) => (
              <div key={k.id} style={{ marginBottom: '10px' }}>
                <span className={styles.datesBig}>
                  {getCourseTypeBySlug(k.course_type)?.label || k.course_type} — {k.termine} Termine à {k.dauer_min} mins
                </span>
                {k.termin_daten && k.termin_daten.length > 0 && (
                  <div className={styles.terminListe}>
                    {k.termin_daten.map((datum) => (
                      <span key={datum} className={styles.terminDatum}>{formatDatumDE(datum)}</span>
                    ))}
                  </div>
                )}
              </div>
            ))}
            <span className={styles.price}>
              {rabattRechnung?.codeAngewendet ? (
                <>€{rabattRechnung.preis} mit Rabattcode <span className={styles.termineText}>{' '}statt €{effektivPreisPaket} (Paketpreis)</span></>
              ) : (
                <>€{effektivPreisPaket} (Paketpreis)</>
              )}
              {quereinstiegHinweis(selectedPaket.kurs1, selectedPaket.kurs2) && (
                <span className={styles.termineText}>{quereinstiegHinweis(selectedPaket.kurs1, selectedPaket.kurs2)}</span>
              )}
            </span>
          </>
        ) : (
          <>
            <span className={styles.datesBig}>{selectedCourse.termine} Termine à {selectedCourse.dauer_min} mins</span>
            {selectedCourse.termin_daten && selectedCourse.termin_daten.length > 0 ? (
              <div className={styles.terminListe}>
                {selectedCourse.termin_daten.map((datum) => (
                  <span key={datum} className={styles.terminDatum}>{formatDatumDE(datum)}</span>
                ))}
              </div>
            ) : (
              selectedCourse.start_datum && selectedCourse.end_datum && (
                <span className={styles.datesBig}>
                  {new Date(selectedCourse.start_datum).toLocaleDateString('de-DE')} – {new Date(selectedCourse.end_datum).toLocaleDateString('de-DE')}
                </span>
              )
            )}
            {selectedPartner && (
              <>
                <span className={styles.datesBig} style={{ marginTop: 14 }}>
                  {getCourseTypeBySlug(selectedPartner.course_type)?.label || selectedPartner.course_type} · {selectedPartner.name}
                </span>
                <span className={styles.datesBig}>{selectedPartner.termine} Termine à {selectedPartner.dauer_min} mins</span>
                {selectedPartner.termin_daten && selectedPartner.termin_daten.length > 0 && (
                  <div className={styles.terminListe}>
                    {selectedPartner.termin_daten.map((datum) => (
                      <span key={datum} className={styles.terminDatum}>{formatDatumDE(datum)}</span>
                    ))}
                  </div>
                )}
              </>
            )}
            <span className={styles.price}>
              {rabattRechnung?.codeAngewendet ? (
                <>
                  €{rabattRechnung.preis} mit Rabattcode
                  <span className={styles.termineText}>{' '}statt €{zeigeKombiWunsch && extra.kombiWunsch ? kombiWunschPreis : effektivPreisKurs}</span>
                  {quereinstiegHinweis(selectedCourse, selectedPartner) && (
                    <span className={styles.termineText}>{quereinstiegHinweis(selectedCourse, selectedPartner)}</span>
                  )}
                </>
              ) : zeigeKombiWunsch && extra.kombiWunsch ? (
                'Preis siehe Anmeldung'
              ) : (
                <>
                  €{effektivPreisKurs}
                  {rabattiertKurs && (
                    <span className={styles.termineText}>{' '}statt €{selectedCourse.preis}</span>
                  )}
                  {rabattiertKurs && selectedCourse.rabatt_hinweis && (
                    <span className={styles.termineText}>{' '}(rabattiert {selectedCourse.rabatt_hinweis})</span>
                  )}
                  {quereinstiegHinweis(selectedCourse, selectedPartner) && (
                    <span className={styles.termineText}>{quereinstiegHinweis(selectedCourse, selectedPartner)}</span>
                  )}
                </>
              )}
            </span>
          </>
        )}
      </div>

      <form className={styles.form} onSubmit={handleSubmit}>
        <div className={styles.section}>
          <h3>Deine Angaben</h3>
          <div className={styles.row}>
            <div className={styles.group}>
              <label>Vorname *</label>
              <input type="text" required value={general.vorname} onChange={(e) => setGeneral({ ...general, vorname: e.target.value })} />
            </div>
            <div className={styles.group}>
              <label>Nachname *</label>
              <input type="text" required value={general.nachname} onChange={(e) => setGeneral({ ...general, nachname: e.target.value })} />
            </div>
          </div>
          <div className={styles.row}>
            <div className={styles.group}>
              <label>Email-Adresse *</label>
              <input type="email" required value={general.email} onChange={(e) => setGeneral({ ...general, email: e.target.value })} />
            </div>
            <div className={styles.group}>
              <label>Telefonnummer *</label>
              <input type="tel" required value={general.telefon} onChange={(e) => setGeneral({ ...general, telefon: e.target.value })} />
            </div>
          </div>
          <div className={`${styles.row} ${styles.rowFull}`}>
            <div className={styles.group}>
              <label>Straße & Hausnummer *</label>
              <input type="text" required value={general.strasse} onChange={(e) => setGeneral({ ...general, strasse: e.target.value })} />
            </div>
          </div>
          <div className={styles.row}>
            <div className={styles.group}>
              <label>PLZ *</label>
              <input type="text" required value={general.plz} onChange={(e) => setGeneral({ ...general, plz: e.target.value })} />
            </div>
            <div className={styles.group}>
              <label>Ort *</label>
              <input type="text" required value={general.ort} onChange={(e) => setGeneral({ ...general, ort: e.target.value })} />
            </div>
          </div>
          {zeigeKombiWunsch && (
            <KombiWunschSection
              values={extra}
              onChange={(field, value) => setExtra({ ...extra, [field]: value })}
              kombiWunschPreis={kombiWunschPreis}
              normalPreis={effektivPreisKurs}
            />
          )}

          <div className={styles.checkboxGroup}>
            <input type="checkbox" id="dsgvo" required checked={general.dsgvo} onChange={(e) => setGeneral({ ...general, dsgvo: e.target.checked })} />
            <label htmlFor="dsgvo">Ich habe die Datenschutzerklärung gelesen und akzeptiert *</label>
          </div>
          <div className={styles.checkboxGroup}>
            <input type="checkbox" id="agb" required checked={general.agb} onChange={(e) => setGeneral({ ...general, agb: e.target.checked })} />
            <label htmlFor="agb">
              Ich habe die{' '}
              <AgbLink offen={agbOffen} setOffen={setAgbOffen} />{' '}
              gelesen, insbesondere die Hinweise zu Verbindlichkeit der Buchung und Stornierung, und
              akzeptiere sie *
            </label>
          </div>
          <AgbRahmen offen={agbOffen} setOffen={setAgbOffen} />
          <div className={styles.checkboxGroup}>
            <input type="checkbox" id="antirassismus" required checked={general.antirassismus} onChange={(e) => setGeneral({ ...general, antirassismus: e.target.checked })} />
            <label htmlFor="antirassismus">
              Ich bekenne mich zu einem respektvollen, diskriminierungsfreien Miteinander und lehne
              Rassismus in jeder Form ab *
            </label>
          </div>
        </div>

        <RabattcodeSection
          wert={rabattEingabe}
          onChange={(v) => setRabattEingabe(v)}
          onPruefen={rabattPruefen}
          pruefend={rabattPruefend}
          ergebnis={rabattAktuell}
          rechnung={rabattRechnung}
        />

        <GutscheinSection
          values={gutschein}
          onChange={(field, value) => setGutschein({ ...gutschein, [field]: value })}
          foto={gutscheinFoto}
          onFotoChange={setGutscheinFoto}
          kursbetrag={selectedPaket ? effektivPreisPaket : effektivPreisKurs}
        />

        {selectedPaket ? (
          <>
            <ExtraFields
              courseTypeSlug={selectedPaket.kurs1.course_type}
              values={extra}
              onChange={(field, value) => setExtra({ ...extra, [field]: value })}
            />
            {selectedPaket.kurs2.course_type !== selectedPaket.kurs1.course_type && (
              <ExtraFields
                courseTypeSlug={selectedPaket.kurs2.course_type}
                values={extra}
                onChange={(field, value) => setExtra({ ...extra, [field]: value })}
              />
            )}
          </>
        ) : (
          <ExtraFields
            courseTypeSlug={selectedCourse.course_type}
            values={extra}
            onChange={(field, value) => setExtra({ ...extra, [field]: value })}
          />
        )}

        {submitError && <p className={styles.empty}>{submitError}</p>}

        <button type="submit" className={styles.submitButton} disabled={submitting}>
          {submitting ? 'Wird gesendet …' : 'Anmeldung absenden'}
        </button>
      </form>
    </>
  )

  return (
    <div className={styles.container}>
      <div className={styles.logoHeader}>
        <img src="/logo.png" alt="Bauch · Baby · Beckenboden" className={styles.logo} />
      </div>

      <div className={styles.termineSection}>
        {loading && <p className={styles.emptyLight}>Lade Kurse …</p>}
        {loadError && (
          <p className={styles.emptyLight}>
            {vorabKursId ? 'Dieser Anmeldelink ist nicht (mehr) gültig.' : 'Kurse konnten nicht geladen werden.'}
          </p>
        )}
        {!loading && !loadError && courses.length === 0 && (
          <p className={styles.emptyLight}>Aktuell sind keine {courseType.label}-Kurse zur Anmeldung freigegeben.</p>
        )}
        {!loading && !loadError && !vorabKursId && courses.length > 0 && (
          <p className={styles.emptyLight}>Alle Kurse kannst Du vor Ort oder online buchen: Wähle einfach die passende Kachel.</p>
        )}
        {kombiGetrennt && kombiAnsicht && (
          <AnsichtLink text="Zurück zu den Einzelkursen" hinweis="Alle Kurse ohne Kombi" ziel={window.location.pathname} />
        )}
        {primaerKurse.map((c) => {
          const ps = partnerListeVon(c)
          return (
            <Fragment key={c.id}>
              {!(kombiGetrennt && kombiAnsicht && ps.length > 0) && (
              <TerminBox
                course={c}
                solo={ps.length > 0}
                label={wochentagVonKurs(c)}
                spotsLeft={platzFrei(c)}
                selected={selectedId === c.id && !partnerSel}
                onSelect={() => waehleKurs(c.id, '')}
              />
              )}
              {selectedId === c.id && !partnerSel && anmeldeFormular}
              {!(kombiGetrennt && kombiAnsicht && ps.length > 0) && !c.ist_online && onlineMap[c.online_partner_id] && (
                <Fragment>
                  <OnlineBox
                    spotsLeft={platzFrei(onlineMap[c.online_partner_id])}
                    selected={selectedId === c.online_partner_id && !partnerSel}
                    onSelect={() => waehleKurs(c.online_partner_id, '')}
                  />
                  {selectedId === c.online_partner_id && !partnerSel && anmeldeFormular}
                </Fragment>
              )}
              {(!kombiGetrennt || kombiAnsicht) && ps.map((p) => {
                // Online-Variante der Kombi: beide Online-Partner zusammen
                const oc = !c.ist_online ? onlineMap[c.online_partner_id] : null
                const op = oc && !p.ist_online ? onlineMap[p.online_partner_id] : null
                return (
                  <Fragment key={p.id}>
                    <TerminBox
                      course={c}
                      partner={p}
                      label={wochentagVonKurs(c)}
                      spotsLeft={spotsLeftFuer(c, p)}
                      selected={selectedId === c.id && partnerSel === p.id}
                      onSelect={() => waehleKurs(c.id, p.id)}
                    />
                    {selectedId === c.id && partnerSel === p.id && anmeldeFormular}
                    {oc && op && (
                      <Fragment>
                        <OnlineBox
                          zusatz={`Kombi mit ${getCourseTypeBySlug(p.course_type)?.label || p.course_type}`}
                          spotsLeft={spotsLeftFuer(oc, op)}
                          selected={selectedId === oc.id && partnerSel === op.id}
                          onSelect={() => waehleKurs(oc.id, op.id)}
                        />
                        {selectedId === oc.id && partnerSel === op.id && anmeldeFormular}
                      </Fragment>
                    )}
                  </Fragment>
                )
              })}
            </Fragment>
          )
        })}
        {komboKurse.map((c) => (
          <Fragment key={c.id}>
            <TerminBox
              course={c}
              label="Kombi-Kurse"
              comboLabel={getCourseTypeBySlug(c.course_type)?.label || c.course_type}
              spotsLeft={platzFrei(c)}
              selected={selectedId === c.id}
              onSelect={(id) => waehleKurs(id, '')}
            />
            {selectedId === c.id && anmeldeFormular}
            {!c.ist_online && onlineMap[c.online_partner_id] && (
              <Fragment>
                <OnlineBox
                  spotsLeft={platzFrei(onlineMap[c.online_partner_id])}
                  selected={selectedId === c.online_partner_id && !partnerSel}
                  onSelect={() => waehleKurs(c.online_partner_id, '')}
                />
                {selectedId === c.online_partner_id && !partnerSel && anmeldeFormular}
              </Fragment>
            )}
          </Fragment>
        ))}
        {pakete.map((p) => (
          <Fragment key={p.id}>
            <PaketBox
              paket={p}
              spotsLeft={spotsLeftFuerPaket(p)}
              selected={selectedPaketId === p.id}
              onSelect={(id) => { setSelectedPaketId((prev) => (prev === id ? '' : id)); setSelectedId('') }}
            />
            {selectedPaketId === p.id && anmeldeFormular}
          </Fragment>
        ))}
        {!vorabKursId && !(kombiGetrennt && kombiAnsicht) && kartenAngebote.map((a) => <KartenBox key={a.id} angebot={a} />)}
        {kombiGetrennt && !kombiAnsicht && hatKombis && (
          <AnsichtLink text="Kombikurse" hinweis="Somatic Yoga zusammen mit Körpermitte & Beckenboden" ziel={`${window.location.pathname}?ansicht=kombi`} />
        )}
      </div>
    </div>
  )
}
