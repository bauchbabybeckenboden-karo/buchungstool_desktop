import { useEffect, useState } from 'react'
import { AgbLink, AgbRahmen } from '../components/AgbBox.jsx'
import styles from './Booking.module.css'
import { supabase } from '../supabase.js'

// AchtsamZeit – Eure We-time: Anfrageseite (Stand 20.12.2026).
// Einzeltermin für eine Gruppe (bis 6 Personen), nur vor Ort, Festpreis 160 €.
// Die Anfrage geht über die Netlify-Funktion achtsamzeit-anfrage an Apps Script
// (BBB 1). Karo bestätigt den Termin in der Admin-App, erst dann ist er gebucht.

const PREIS = 160
const MAX_WEITERE = 5
const FORMATE = [
  { wert: 'Somatic Yoga', info: 'Sanft, körperorientiert, zum Ankommen und Entspannen' },
  { wert: 'Somatic Körpermitte', info: 'Achtsame Arbeit mit Körpermitte und Beckenboden' },
]
const TAGESZEITEN = [
  { wert: 'egal', text: 'Tageszeit egal' },
  { wert: 'vormittags', text: 'vormittags' },
  { wert: 'nachmittags', text: 'nachmittags' },
  { wert: 'abends', text: 'abends' },
]

function heuteISO() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date())
}

export default function AchtsamZeit() {
  const [format, setFormat] = useState('')
  const [wunsch, setWunsch] = useState([{ datum: '', tageszeit: 'egal' }])
  const [person, setPerson] = useState({ vorname: '', nachname: '', email: '', telefon: '' })
  const [weitere, setWeitere] = useState([{ name: '', email: '' }])
  const [gutscheinNr, setGutscheinNr] = useState('')
  const [foto, setFoto] = useState(null)
  const [nachricht, setNachricht] = useState('')
  const [consent, setConsent] = useState({ dsgvo: false, agb: false, antirassismus: false })
  const [agbOffen, setAgbOffen] = useState(false)
  const [website, setWebsite] = useState('') // Honeypot
  const [senden, setSenden] = useState(false)
  const [fehler, setFehler] = useState('')
  const [fertig, setFertig] = useState(false)

  // Höhe an ein einbettendes iFrame melden (wie Booking.jsx)
  useEffect(() => {
    if (window.parent === window) return
    function sendeHoehe() {
      window.parent.postMessage({ type: 'bbb-booking-resize', height: document.documentElement.scrollHeight }, '*')
    }
    sendeHoehe()
    const observer = new ResizeObserver(sendeHoehe)
    observer.observe(document.documentElement)
    return () => observer.disconnect()
  }, [])

  function wunschAendern(i, feld, wert) {
    setWunsch(wunsch.map((w, j) => (j === i ? { ...w, [feld]: wert } : w)))
  }
  function weitereAendern(i, feld, wert) {
    setWeitere(weitere.map((p, j) => (j === i ? { ...p, [feld]: wert } : p)))
  }

  async function fotoHochladen(file) {
    const endung = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
    const pfad = `achtsamzeit-${Date.now()}-${Math.random().toString(36).slice(2)}.${endung}`
    const { error } = await supabase.storage.from('gutschein-fotos').upload(pfad, file, { contentType: file.type || 'image/jpeg' })
    if (error) throw error
    return supabase.storage.from('gutschein-fotos').getPublicUrl(pfad).data.publicUrl
  }

  async function absenden(e) {
    e.preventDefault()
    setFehler('')
    if (!format) { setFehler('Bitte wähle aus, was Ihr machen möchtet.'); return }
    if (!wunsch.some((w) => w.datum)) { setFehler('Bitte gib mindestens einen Wunschtermin an.'); return }
    setSenden(true)
    try {
      let gutscheinFotoUrl = ''
      if (foto) {
        try {
          gutscheinFotoUrl = await fotoHochladen(foto)
        } catch {
          // Foto ist freiwillig - Anfrage geht trotzdem raus.
          gutscheinFotoUrl = ''
        }
      }
      const r = await fetch('/.netlify/functions/achtsamzeit-anfrage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          format,
          wunschtermine: wunsch.filter((w) => w.datum),
          ...person,
          weitere: weitere.filter((p) => p.name.trim()),
          gutscheinNr,
          gutscheinFotoUrl,
          nachricht,
          consent,
          website,
        }),
      })
      const d = await r.json().catch(() => ({}))
      if (!r.ok || !d.ok) throw new Error(d.fehler || 'Die Anfrage konnte gerade nicht gesendet werden.')
      setFertig(true)
    } catch (err) {
      setFehler(`${err.message} Bitte versuch es noch einmal.`)
    } finally {
      setSenden(false)
    }
  }

  if (fertig) {
    return (
      <div className={styles.container}>
        <div className={styles.details}>
          <h3>Danke für Eure Anfrage!</h3>
          <p>Ich schaue mir Eure Wunschtermine an und melde mich mit einer Terminbestätigung bei Dir. Bis dahin ist noch nichts verbindlich.</p>
          <p>Deine Karo ♦</p>
        </div>
      </div>
    )
  }

  const heute = heuteISO()

  return (
    <div className={styles.container}>
      <div className={styles.logoHeader}>
        <img src="/logo.png" alt="Bauch · Baby · Beckenboden" className={styles.logo} />
      </div>

      <div className={styles.details}>
        <h3>AchtsamZeit – Eure We-time</h3>
        <span className={styles.datesBig}>Bis zu 6 Personen · vor Ort in Kassel Wehlheiden · 75–90 Minuten</span>
        <span className={styles.price}>€{PREIS} für Eure Gruppe</span>
        <p className={styles.termineText}>
          Eine Stunde nur für Euch: Ihr sucht Euch aus, was Ihr machen möchtet, und schlagt mir bis zu drei Wunschtermine vor.
          Ich melde mich mit einer Terminbestätigung. Die Anfrage ist unverbindlich.
        </p>
      </div>

      <form className={styles.form} onSubmit={absenden}>
        <div className={styles.section}>
          <h3>Was möchtet Ihr machen? *</h3>
          {FORMATE.map((f) => (
            <div className={styles.checkboxGroup} key={f.wert}>
              <input type="radio" id={`format-${f.wert}`} name="format" checked={format === f.wert} onChange={() => setFormat(f.wert)} />
              <label htmlFor={`format-${f.wert}`}><strong>{f.wert}</strong> – {f.info}</label>
            </div>
          ))}
        </div>

        <div className={styles.section}>
          <h3>Eure Wunschtermine *</h3>
          {wunsch.map((w, i) => (
            <div className={styles.row} key={i}>
              <div className={styles.group}>
                <label>{i + 1}. Wunschtermin</label>
                <input type="date" min={heute} value={w.datum} required={i === 0} onChange={(e) => wunschAendern(i, 'datum', e.target.value)} />
              </div>
              <div className={styles.group}>
                <label>Tageszeit</label>
                <select value={w.tageszeit} onChange={(e) => wunschAendern(i, 'tageszeit', e.target.value)}>
                  {TAGESZEITEN.map((t) => <option key={t.wert} value={t.wert}>{t.text}</option>)}
                </select>
              </div>
            </div>
          ))}
          {wunsch.length < 3 && (
            <button type="button" onClick={() => setWunsch([...wunsch, { datum: '', tageszeit: 'egal' }])}>
              + weiteren Wunschtermin
            </button>
          )}
        </div>

        <div className={styles.section}>
          <h3>Deine Angaben</h3>
          <div className={styles.row}>
            <div className={styles.group}>
              <label>Vorname *</label>
              <input type="text" required maxLength={60} value={person.vorname} onChange={(e) => setPerson({ ...person, vorname: e.target.value })} />
            </div>
            <div className={styles.group}>
              <label>Nachname *</label>
              <input type="text" required maxLength={60} value={person.nachname} onChange={(e) => setPerson({ ...person, nachname: e.target.value })} />
            </div>
          </div>
          <div className={styles.row}>
            <div className={styles.group}>
              <label>E-Mail-Adresse *</label>
              <input type="email" required maxLength={120} value={person.email} onChange={(e) => setPerson({ ...person, email: e.target.value })} />
            </div>
            <div className={styles.group}>
              <label>Telefonnummer *</label>
              <input type="tel" required maxLength={40} value={person.telefon} onChange={(e) => setPerson({ ...person, telefon: e.target.value })} />
            </div>
          </div>
        </div>

        <div className={styles.section}>
          <h3>Wer kommt noch mit?</h3>
          <p className={styles.termineText}>
            Bis zu 5 weitere Personen. Mit E-Mail-Adresse bekommt jede ihre Bestätigung und den Fragebogen selbst.
            Ohne E-Mail-Adresse gibst Du die Infos bitte weiter.
          </p>
          {weitere.map((p, i) => (
            <div className={styles.row} key={i}>
              <div className={styles.group}>
                <label>Name</label>
                <input type="text" maxLength={80} value={p.name} onChange={(e) => weitereAendern(i, 'name', e.target.value)} />
              </div>
              <div className={styles.group}>
                <label>E-Mail (freiwillig)</label>
                <input type="email" maxLength={120} value={p.email} onChange={(e) => weitereAendern(i, 'email', e.target.value)} />
              </div>
            </div>
          ))}
          {weitere.length < MAX_WEITERE && (
            <button type="button" onClick={() => setWeitere([...weitere, { name: '', email: '' }])}>
              + weitere Person
            </button>
          )}
        </div>

        <div className={styles.section}>
          <h3>Gutschein (optional)</h3>
          <div className={styles.row}>
            <div className={styles.group}>
              <label>Gutscheinnummer</label>
              <input type="text" maxLength={20} autoCapitalize="characters" value={gutscheinNr} onChange={(e) => setGutscheinNr(e.target.value)} />
            </div>
            <div className={styles.group}>
              <label>Foto vom Gutschein (freiwillig)</label>
              <input type="file" accept="image/*" onChange={(e) => setFoto(e.target.files?.[0] || null)} />
            </div>
          </div>
        </div>

        <div className={styles.section}>
          <h3>Nachricht an mich (optional)</h3>
          <textarea rows={3} maxLength={1000} value={nachricht} onChange={(e) => setNachricht(e.target.value)} style={{ width: '100%', boxSizing: 'border-box' }} />
          {/* Honeypot: für Menschen unsichtbar */}
          <input type="text" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)}
            style={{ position: 'absolute', left: '-9999px', width: 1, height: 1, opacity: 0 }} aria-hidden="true" />
        </div>

        <div className={styles.section}>
          <div className={styles.checkboxGroup}>
            <input type="checkbox" id="az-dsgvo" required checked={consent.dsgvo} onChange={(e) => setConsent({ ...consent, dsgvo: e.target.checked })} />
            <label htmlFor="az-dsgvo">Ich habe die Datenschutzerklärung gelesen und akzeptiert *</label>
          </div>
          <div className={styles.checkboxGroup}>
            <input type="checkbox" id="az-agb" required checked={consent.agb} onChange={(e) => setConsent({ ...consent, agb: e.target.checked })} />
            <label htmlFor="az-agb">Ich habe die <AgbLink offen={agbOffen} setOffen={setAgbOffen} /> gelesen und akzeptiere sie *</label>
          </div>
          <AgbRahmen offen={agbOffen} setOffen={setAgbOffen} />
          <div className={styles.checkboxGroup}>
            <input type="checkbox" id="az-anti" required checked={consent.antirassismus} onChange={(e) => setConsent({ ...consent, antirassismus: e.target.checked })} />
            <label htmlFor="az-anti">Ich bekenne mich zu einem respektvollen, diskriminierungsfreien Miteinander und lehne Rassismus in jeder Form ab *</label>
          </div>
        </div>

        {fehler && <p className={styles.empty}>{fehler}</p>}

        <button type="submit" className={styles.submitButton} disabled={senden}>
          {senden ? 'Wird gesendet …' : 'Anfrage senden'}
        </button>
        <p className={styles.termineText}>Unverbindlich. Ich melde mich mit einer Terminbestätigung bei Dir.</p>
      </form>
    </div>
  )
}
