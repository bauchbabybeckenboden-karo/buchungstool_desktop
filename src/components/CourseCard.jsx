import { useEffect, useState } from 'react'
import styles from './CourseCard.module.css'
import { getCourseTypeBySlug, COURSE_TYPES } from '../courseTypes.js'
import { supabase } from '../supabase.js'
import { calculatePreis } from '../pricing.js'
import { formatDatumDE, ersterTermin } from '../dateUtils.js'
import KursabfrageAbgleich from './KursabfrageAbgleich.jsx'

// Kursname inkl. erstem Termin, für Auswahl-Dropdowns - ohne Datum sind
// gleichnamige Kurse (z.B. mehrere "Mamafit Freitags"-Durchläufe) nicht zu
// unterscheiden und es wird leicht der falsche ausgewählt.
function kursLabelMitDatum(kurs) {
  const datum = formatDatumDE(ersterTermin(kurs))
  return datum ? `${kurs.name} (ab ${datum})` : kurs.name
}

export default function CourseCard({ course, siblingCourses, alleKurse = [], onUpdateLocal, onSave, onReload, collapsed, onToggleCollapsed }) {
  const [showParticipants, setShowParticipants] = useState(false)
  const [participants, setParticipants] = useState([])
  const [participantsError, setParticipantsError] = useState(null)
  const [participantsLoading, setParticipantsLoading] = useState(false)
  const [saveError, setSaveError] = useState(null)
  const courseType = getCourseTypeBySlug(course.course_type)
  // Sobald Einzeltermine vorhanden sind, werden Anzahl, Erster/Letzter Termin und
  // Preis in der Datenbank automatisch daraus berechnet (Trigger kurse_abgeleitete_felder).
  const hatEinzeltermine = Array.isArray(course.termin_daten) && course.termin_daten.length > 0
  const autoHinweis = 'Wird automatisch aus den Einzelterminen berechnet'

  // Kompakte Datumsanzeige für die eingeklappte Kachel (nur Name & Daten,
  // siehe collapsed-Header unten) - erster bis letzter Termin, oder nur der
  // erste, falls kein Enddatum bekannt ist.
  const datumsRange = (() => {
    const start = formatDatumDE(course.start_datum)
    const ende = formatDatumDE(course.end_datum)
    if (start && ende && start !== ende) return `${start} – ${ende}`
    return start || ende || 'Kein Termin'
  })()

  useEffect(() => {
    if (showParticipants) loadParticipants()
  }, [showParticipants])

  async function loadParticipants() {
    setParticipantsLoading(true)
    const { data, error } = await supabase.from('buchungen').select('*').eq('kurs_id', course.id)
    if (error) setParticipantsError('Anmeldeliste erfordert Admin-Login (noch einzurichten).')
    else {
      setParticipants(data || [])
      setParticipantsError(null)
    }
    setParticipantsLoading(false)
  }

  async function handleField(field, value) {
    onUpdateLocal(course.id, { [field]: value })
    const error = await onSave(course.id, { [field]: value })
    setSaveError(error ? 'Speichern erfordert Admin-Login (noch einzurichten).' : null)
  }

  function toggleZusatzType(slug) {
    const current = course.zusatz_course_types || []
    const next = current.includes(slug) ? current.filter((s) => s !== slug) : [...current, slug]
    handleField('zusatz_course_types', next)
  }

  // Gespeichert wird immer nur der EINZELPREIS (Termine x Satz). Der Kombi-Preis
  // mit einem Partnerkurs wird auf der Buchungsseite live aus beiden Kursen berechnet.
  function recalcPreis() {
    const neuerPreis = calculatePreis(course.course_type, course.termine, [])
    if (neuerPreis !== null) handleField('preis', neuerPreis)
  }

  function togglePartner(partnerId) {
    const current = course.kombi_partner_ids || []
    const next = current.includes(partnerId) ? current.filter((x) => x !== partnerId) : [...current, partnerId]
    handleField('kombi_partner_ids', next)
  }

  async function removeParticipant(participant) {
    // Kombi-Paket-Anmeldungen bestehen aus ZWEI verknüpften Zeilen (eine pro
    // gebündeltem Kurs, gleiche paket_id). Wird eine davon entfernt, muss
    // auch die zugehörige zweite Zeile im anderen Kurs mit entfernt werden -
    // sonst bliebe die Teilnehmerin dort halb angemeldet stehen.
    if (participant.paket_id) {
      const bestaetigt = window.confirm(
        'Das ist eine Kurs-Paket-Anmeldung. Beim Entfernen wird die Teilnehmerin aus BEIDEN gebündelten Kursen entfernt. Fortfahren?'
      )
      if (!bestaetigt) return

      const { error } = await supabase.from('buchungen').delete().eq('paket_id', participant.paket_id).eq('email', participant.email)
      if (error) {
        alert('Entfernen erfordert Admin-Login (noch einzurichten).')
        return
      }
      loadParticipants()
      return
    }

    // Kombikurs mit Partnerkurs: zwei verknüpfte Zeilen (gleiche kombiGruppe) -
    // beim Entfernen wird die Teilnehmerin aus beiden Kursen genommen.
    const kombiGruppe = participant.zusatzfelder?.kombiGruppe
    if (kombiGruppe) {
      const bestaetigt = window.confirm(
        'Das ist eine Kombikurs-Anmeldung. Beim Entfernen wird die Teilnehmerin aus BEIDEN Kursen entfernt. Fortfahren?'
      )
      if (!bestaetigt) return
      const { error } = await supabase.from('buchungen').delete().filter('zusatzfelder->>kombiGruppe', 'eq', kombiGruppe)
      if (error) {
        alert('Entfernen erfordert Admin-Login (noch einzurichten).')
        return
      }
      loadParticipants()
      return
    }

    const { error } = await supabase.from('buchungen').delete().eq('id', participant.id)
    if (error) {
      alert('Entfernen erfordert Admin-Login (noch einzurichten).')
      return
    }
    loadParticipants()
  }

  // Kombi-Wunsch manuell bestätigen/ablehnen (überschreibt bzw. ergänzt die
  // automatische Prüfung beim Buchungseingang, siehe send-booking-emails.mjs
  // -> speichereKombiBestaetigung). So bleibt der Status dauerhaft hier in
  // der Teilnehmerinnenliste sichtbar, statt nur einmalig in der
  // Admin-Benachrichtigungsmail aufzutauchen. Wird dabei auf "bestätigt"
  // gesetzt, bekommt die Teilnehmerin zusätzlich automatisch eine kurze
  // Bestätigungsmail (send-booking-emails.mjs, action "kombiBestaetigung") -
  // sonst würde nur Karo im Admin-Bereich davon erfahren, die Teilnehmerin
  // selbst nie.
  async function setKombiBestaetigung(participant, wert) {
    const { error } = await supabase
      .from('buchungen')
      .update({ kombi_wunsch_bestaetigt: wert })
      .eq('id', participant.id)
    if (error) {
      alert('Speichern erfordert Admin-Login (noch einzurichten).')
      return
    }
    setParticipants((prev) =>
      prev.map((p) => (p.id === participant.id ? { ...p, kombi_wunsch_bestaetigt: wert } : p))
    )
    if (wert) {
      // Admin-Login mitschicken - die Funktion prüft serverseitig, dass Karo eingeloggt ist.
      const { data: { session } } = await supabase.auth.getSession()
      fetch('/.netlify/functions/send-booking-emails', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session?.access_token || ''}` },
        body: JSON.stringify({ action: 'kombiBestaetigung', buchungId: participant.id }),
      }).catch(() => {})
    }
  }

  // Kombi-Wunsch-Preis von Hand anpassen (Vorschlag ist normalerweise 10%
  // Rabatt auf den Zusatzkurs, siehe Booking.jsx) - z.B. wenn Karo einen
  // krummen/abweichenden Preis vereinbart hat. Landet direkt in
  // zusatzfelder.kombiPreisGeschaetzt, denselben Wert, den auch die
  // automatische wie die manuelle Bestätigungsmail verschickt.
  async function setKombiPreis(participant, neuerPreis) {
    const neueZusatzfelder = { ...(participant.zusatzfelder || {}), kombiPreisGeschaetzt: neuerPreis }
    const { error } = await supabase
      .from('buchungen')
      .update({ zusatzfelder: neueZusatzfelder })
      .eq('id', participant.id)
    if (error) {
      alert('Speichern erfordert Admin-Login (noch einzurichten).')
      return
    }
    setParticipants((prev) =>
      prev.map((p) => (p.id === participant.id ? { ...p, zusatzfelder: neueZusatzfelder } : p))
    )
  }

  async function moveParticipant(id, toCourseId) {
    const { error } = await supabase.from('buchungen').update({ kurs_id: toCourseId }).eq('id', id)
    if (error) {
      alert('Verschieben erfordert Admin-Login (noch einzurichten).')
      return
    }
    loadParticipants()
    if (onReload) onReload()
  }

  async function duplicateCourse() {
    // Kopiert alle Kursdaten in einen neuen, noch unsichtbaren Kurs - praktisch
    // z.B. um aus einem Präsenzkurs schnell die Online-Variante abzuleiten
    // (danach nur noch "Online-Kurs" ankreuzen und ggf. Uhrzeit anpassen).
    const {
      id, created_at, ...kopierbareFelder
    } = course

    const { error } = await supabase.from('kurse').insert({
      ...kopierbareFelder,
      name: `${course.name} (Kopie)`,
      sichtbar_auf_website: false,
      source_gruppen_key: null,
    })

    if (error) {
      alert('Duplizieren erfordert Admin-Login (noch einzurichten).')
      return
    }
    if (onReload) onReload()
  }

  async function deleteCourse() {
    // Vorher zählen, wie viele Anmeldungen betroffen wären - beim Löschen
    // eines Kurses werden über die Datenbank-Verknüpfung automatisch auch
    // ALLE dazugehörigen Anmeldungen mitgelöscht (unwiderruflich).
    const { count, error: countError } = await supabase
      .from('buchungen')
      .select('id', { count: 'exact', head: true })
      .eq('kurs_id', course.id)

    if (countError) {
      alert('Löschen erfordert Admin-Login (noch einzurichten).')
      return
    }

    // Prüfen, ob dieser Kurs Teil eines Kombi-Pakets ist - kurs_pakete
    // verweist per ON DELETE CASCADE auf seine beiden Kurse, ein Paket würde
    // beim Löschen dieses Kurses also STILLSCHWEIGEND mit verschwinden.
    const { data: betroffenePakete, error: paketeError } = await supabase
      .from('kurs_pakete')
      .select('id, name')
      .or(`kurs_id_1.eq.${course.id},kurs_id_2.eq.${course.id}`)

    if (paketeError) {
      alert('Löschen erfordert Admin-Login (noch einzurichten).')
      return
    }

    let warnung =
      count > 0
        ? `Dieser Kurs hat noch ${count} Anmeldung(en). Beim Löschen werden diese Anmeldungen mitgelöscht (eine Kopie bleibt im Papierkorb). Kurs "${course.name}" trotzdem löschen?`
        : `Kurs "${course.name}" wirklich löschen? Eine Kopie bleibt im Papierkorb und kann wiederhergestellt werden.`

    if (betroffenePakete && betroffenePakete.length > 0) {
      const namen = betroffenePakete.map((p) => p.name).join(', ')
      warnung += `\n\nACHTUNG: Dieser Kurs ist Teil von ${betroffenePakete.length} Kurs-Paket(en) (${namen}). Diese Pakete werden beim Löschen automatisch mit entfernt!`
    }

    if (!window.confirm(warnung)) return

    const { error } = await supabase.from('kurse').delete().eq('id', course.id)
    if (error) {
      alert('Löschen erfordert Admin-Login (noch einzurichten).')
      return
    }
    if (onReload) onReload()
  }

  return (
    <div className={styles.card}>
      <button type="button" className={styles.collapseHeader} onClick={onToggleCollapsed}>
        <span className={styles.collapsePfeil}>{collapsed ? '▸' : '▾'}</span>
        <span className={styles.collapseName}>{course.name}</span>
        <span className={styles.collapseDatum}>{datumsRange}</span>
      </button>

      {!collapsed && (
        <>
      <div className={styles.editFields}>
        <div className={styles.fieldFull}>
          <label>Kursname</label>
          <input value={course.name} onChange={(e) => handleField('name', e.target.value)} />
        </div>
        <div>
          <label>Anzahl Termine</label>
          <input type="number" value={course.termine} disabled={hatEinzeltermine} title={hatEinzeltermine ? autoHinweis : undefined} onChange={(e) => handleField('termine', Number(e.target.value))} />
        </div>
        <div>
          <label>Dauer (min)</label>
          <input type="number" value={course.dauer_min} onChange={(e) => handleField('dauer_min', Number(e.target.value))} />
        </div>
        <div>
          <label>Preis (€)</label>
          <div className={styles.preisRow}>
            <input type="number" value={course.preis} onChange={(e) => handleField('preis', Number(e.target.value))} />
            <button type="button" className={styles.calcButton} onClick={recalcPreis} title="Nach Preisliste berechnen">
              ↻
            </button>
          </div>
        </div>
        <div>
          <label>Reduzierung / vergangenem Termin (€)</label>
          <input
            type="number"
            value={course.reduzierung_pro_termin}
            onChange={(e) => handleField('reduzierung_pro_termin', Number(e.target.value))}
            title="Wie viel der Preis auf der Buchungsseite pro bereits stattgefundenem Termin sinkt (Standard 16€)"
          />
        </div>
        {course.rabatt_aktiv && (
          <div>
            <label>Rabattpreis (€)</label>
            <input
              type="number"
              value={course.rabatt_preis ?? ''}
              onChange={(e) => handleField('rabatt_preis', e.target.value === '' ? null : Number(e.target.value))}
              title="Reduzierter Preis, der anstelle von 'Preis' auf der Buchungsseite angezeigt wird"
            />
          </div>
        )}
        {course.rabatt_aktiv && (
          <div className={styles.fieldFull}>
            <label>Rabatt-Hinweis (für wen)</label>
            <input
              type="text"
              value={course.rabatt_hinweis || ''}
              onChange={(e) => handleField('rabatt_hinweis', e.target.value || null)}
              placeholder="z.B. für Neuanmeldungen"
              title="Wird auf der Buchungsseite direkt neben dem Rabattpreis angezeigt, z.B. 'rabattiert für Neuanmeldungen'"
            />
          </div>
        )}
        <div>
          <label>Max. Teilnehmerinnen</label>
          <input type="number" value={course.max_teilnehmerinnen} onChange={(e) => handleField('max_teilnehmerinnen', Number(e.target.value))} />
        </div>
        <div>
          <label>Erster Termin</label>
          <input type="date" value={course.start_datum || ''} disabled={hatEinzeltermine} title={hatEinzeltermine ? autoHinweis : undefined} onChange={(e) => handleField('start_datum', e.target.value || null)} />
        </div>
        <div>
          <label>Letzter Termin</label>
          <input type="date" value={course.end_datum || ''} disabled={hatEinzeltermine} title={hatEinzeltermine ? autoHinweis : undefined} onChange={(e) => handleField('end_datum', e.target.value || null)} />
        </div>
        <div>
          <label>Uhrzeit (Start)</label>
          <input type="time" value={course.uhrzeit || ''} onChange={(e) => handleField('uhrzeit', e.target.value || null)} />
        </div>
      </div>

      {saveError && <span style={{ fontSize: '11px', color: '#8b6464' }}>{saveError}</span>}

      {course.termin_daten && course.termin_daten.length > 0 && (
        <div className={styles.terminDatenBox}>
          <span className={styles.terminDatenLabel}>Einzeltermine (aus Kursabfrage, inkl. Pausenwochen):</span>
          <div className={styles.terminDatenList}>
            {course.termin_daten.map((d) => (
              <span key={d} className={styles.terminDatenChip}>{d.split('-').reverse().join('.')}</span>
            ))}
          </div>
        </div>
      )}

      <KursabfrageAbgleich
        course={course}
        alleKurse={alleKurse}
        onSave={onSave}
        onUpdateLocal={onUpdateLocal}
        onReload={onReload}
      />

      <div className={styles.participantsRow}>
        <span className={styles.badge}>
          {showParticipants && !participantsError ? `${participants.length} / ${course.max_teilnehmerinnen} Plätze belegt` : 'Belegung ansehen'}
        </span>
        <button className={styles.link} onClick={() => setShowParticipants((v) => !v)}>
          {showParticipants ? 'Teilnehmerinnen ausblenden' : 'Teilnehmerinnen anzeigen'}
        </button>
      </div>

      {showParticipants && (
        <div className={styles.participantsList}>
          {participantsLoading && <span>Lade …</span>}
          {participantsError && <span>{participantsError}</span>}
          {!participantsLoading && !participantsError && participants.length === 0 && <span>Noch keine Anmeldungen.</span>}
          {!participantsError && participants.map((p) => (
            <div className={styles.participantEntry} key={p.id}>
              <span>
                {p.vorname} {p.nachname}{p.paket_id ? ' (Kurs-Paket)' : ''}
                {p.hat_gutschein && (
                  <>
                    {' '}🎟️ Gutschein{p.gutschein_betrag != null ? ` (${p.gutschein_betrag}€)` : ''}
                    {p.gutschein_foto_url && (
                      <> · <a href={p.gutschein_foto_url}>Foto</a></>
                    )}
                  </>
                )}
                {p.rabatt_code_eingabe && (
                  <>
                    {' '}· Code {p.rabatt_code || p.rabatt_code_eingabe}
                    {p.rabatt_code
                      ? (p.rabatt_betrag > 0
                          ? ` (${Number(p.rabatt_prozent)} %, −${Number(p.rabatt_betrag)} €)`
                          : p.rabatt_betrag === 0 ? ' (nicht angewendet, Kombi günstiger)' : ` (${Number(p.rabatt_prozent)} %)`)
                      : ` (ungültig: ${p.rabatt_status || '?'})`}
                  </>
                )}
                {p.preis_berechnet != null && <>{' '}· {Number(p.preis_berechnet)} €</>}
                {p.zusatzfelder?.kombiWunsch && (
                  <>
                    {' '}🔗 Kombi-Wunsch (
                    <input
                      type="number"
                      defaultValue={p.zusatzfelder.kombiPreisGeschaetzt ?? ''}
                      onBlur={(e) => {
                        const wert = e.target.value === '' ? null : Number(e.target.value)
                        if (wert !== (p.zusatzfelder.kombiPreisGeschaetzt ?? null)) setKombiPreis(p, wert)
                      }}
                      title="Preis von Hand anpassen (Vorschlag: 10 € Rabatt) - wirkt sich auf die Bestätigungsmail aus"
                      style={{ width: '55px', fontSize: '11px', padding: '1px 4px' }}
                    />
                    €)
                    {' '}
                    {p.kombi_wunsch_bestaetigt === true && <span style={{ color: '#3a6b3a' }}>✅ bestätigt</span>}
                    {p.kombi_wunsch_bestaetigt === false && <span style={{ color: '#b25858' }}>❗ zu prüfen</span>}
                    {p.kombi_wunsch_bestaetigt === null && <span style={{ color: '#8b6464' }}>… wird geprüft</span>}
                    {' '}
                    <button
                      type="button"
                      className={styles.link}
                      style={{ fontSize: '11px' }}
                      onClick={() => setKombiBestaetigung(p, !p.kombi_wunsch_bestaetigt)}
                      title={
                        p.kombi_wunsch_bestaetigt
                          ? 'Von Hand zurücksetzen, z.B. bei einem Fehler'
                          : 'Von Hand bestätigen, z.B. nach eigener Prüfung deiner Kurslisten - die Teilnehmerin bekommt dann automatisch eine Bestätigungsmail'
                      }
                    >
                      {p.kombi_wunsch_bestaetigt ? '(als nicht bestätigt markieren)' : '(manuell bestätigen → Mail geht raus)'}
                    </button>
                  </>
                )}
              </span>
              <div className={styles.participantActions}>
                <select
                  defaultValue=""
                  onChange={(e) => {
                    if (e.target.value) moveParticipant(p.id, e.target.value)
                  }}
                >
                  <option value="">In diesem Kurs</option>
                  {siblingCourses
                    .filter((c) => c.id !== course.id)
                    .map((c) => (
                      <option key={c.id} value={c.id}>→ {kursLabelMitDatum(c)}</option>
                    ))}
                </select>
                <button className={styles.removeBtn} onClick={() => removeParticipant(p)}>
                  Entfernen
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className={styles.urlHint}>
        Wird angezeigt auf: bauch-baby-beckenboden.de{courseType?.websitePath}
      </div>

      <div className={styles.comboBox}>
        <span className={styles.comboLabel}>Kombikurs — zusätzlich anzeigen auf:</span>
        <div className={styles.comboOptions}>
          {COURSE_TYPES.filter((t) => t.slug !== course.course_type).map((t) => (
            <label key={t.slug} className={styles.comboOption}>
              <input
                type="checkbox"
                checked={(course.zusatz_course_types || []).includes(t.slug)}
                onChange={() => toggleZusatzType(t.slug)}
              />
              {t.label}
            </label>
          ))}
        </div>
        {(course.zusatz_course_types || []).length > 0 && (
          <div style={{ marginTop: 10 }}>
            <span className={styles.comboLabel}>
              Zusätzliche Partnerkurse (Sonderfall - Kombis zeitgleicher Kurse werden automatisch gefunden):
            </span>
            {alleKurse
              .filter((c) => c.id !== course.id && (course.zusatz_course_types || []).includes(c.course_type))
              .map((c) => (
                <label key={c.id} className={styles.comboOption} style={{ display: 'block' }}>
                  <input
                    type="checkbox"
                    checked={(course.kombi_partner_ids || []).includes(c.id)}
                    onChange={() => togglePartner(c.id)}
                  />
                  {(getCourseTypeBySlug(c.course_type)?.label || c.course_type)}: {kursLabelMitDatum(c)}
                </label>
              ))}
          </div>
        )}
      </div>

      <div className={styles.checkboxRow}>
        <input
          type="checkbox"
          id={`online-${course.id}`}
          checked={course.ist_online || false}
          onChange={(e) => handleField('ist_online', e.target.checked)}
        />
        <label htmlFor={`online-${course.id}`}>Online-Kurs (zeigt "ONLINE" auf der Kachel)</label>
      </div>

      <div className={styles.checkboxRow}>
        <input
          type="checkbox"
          id={`rabatt-${course.id}`}
          checked={course.rabatt_aktiv || false}
          onChange={(e) => handleField('rabatt_aktiv', e.target.checked)}
        />
        <label htmlFor={`rabatt-${course.id}`}>Rabatt aktiv (Kurs wird auf der Buchungsseite für alle günstiger angeboten)</label>
      </div>

      {!course.ist_online && (
        <div className={styles.comboBox}>
          <span className={styles.comboLabel}>
            Online-Partnerkurs — wird automatisch auf "Auf Website zeigen" umgeschaltet, sobald dieser Kurs ausgebucht ist:
          </span>
          <select
            value={course.online_partner_id || ''}
            onChange={(e) => handleField('online_partner_id', e.target.value || null)}
          >
            <option value="">— keiner —</option>
            {siblingCourses
              .filter((c) => c.ist_online && c.id !== course.id)
              .map((c) => (
                <option key={c.id} value={c.id}>{kursLabelMitDatum(c)}</option>
              ))}
          </select>
        </div>
      )}

      <div className={styles.checkboxRow}>
        <input
          type="checkbox"
          id={`visible-${course.id}`}
          checked={course.sichtbar_auf_website}
          onChange={(e) => handleField('sichtbar_auf_website', e.target.checked)}
        />
        <label htmlFor={`visible-${course.id}`}>Auf Website zeigen</label>
      </div>

      {course.id && course.course_type && (
        <VorabLink course={course} />
      )}

      <div className={styles.cardActions}>
        <button type="button" className={styles.duplicateButton} onClick={duplicateCourse}>
          Duplizieren
        </button>
        <button type="button" className={styles.deleteButton} onClick={deleteCourse}>
          Kurs löschen
        </button>
      </div>
        </>
      )}
    </div>
  )
}

// Persönlicher Anmeldelink für diesen Kurs - funktioniert auch, solange der
// Kurs noch NICHT auf der Website gezeigt wird. Buchungen darüber zählen
// ganz normal als belegte Plätze.
function VorabLink({ course }) {
  const [kopiert, setKopiert] = useState(false)
  const link = `${window.location.origin}/kurse/${course.course_type}?kurs=${course.id}`
  function kopieren() {
    navigator.clipboard.writeText(link).then(() => {
      setKopiert(true)
      setTimeout(() => setKopiert(false), 2000)
    })
  }
  return (
    <div style={{ margin: '10px 0', padding: '8px 10px', borderRadius: 8, background: 'rgba(139,100,100,0.07)', fontSize: 13 }}>
      <div style={{ fontWeight: 600, marginBottom: 4 }}>Anmeldelink (auch vor Freigabe auf der Website)</div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <span style={{ wordBreak: 'break-all', flex: 1 }}>{link}</span>
        <button type="button" className={styles.duplicateButton} onClick={kopieren}>
          {kopiert ? 'Kopiert' : 'Kopieren'}
        </button>
      </div>
    </div>
  )
}
