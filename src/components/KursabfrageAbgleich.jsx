import { useState } from 'react'
import styles from './CourseCard.module.css'
import { starteKursabfrageAbgleich, beschreibeAenderung } from '../kursabfrageSync.js'

// Abgleich eines Kurses mit der Kursabfrage. Berechnet und geschrieben wird
// ausschließlich auf dem Server (kursabfrage-jetzt.mjs, gleiche Logik wie der
// automatische Abgleich): erst eine Vorschau für diesen Kurs, mit
// "Übernehmen" dann der echte Abgleich. Online-Kurse übernehmen dabei die
// Termine ihres Präsenz-Partners. Terminzahl, Start, Ende und Preis rechnet
// danach der Datenbank-Trigger kurse_abgeleitete_felder. Buchungen bleiben.

export default function KursabfrageAbgleich({ course, onReload }) {
  const [status, setStatus] = useState('idle') // idle | laedt | fertig | fehler
  const [meldung, setMeldung] = useState(null)
  const [eintrag, setEintrag] = useState(null)

  if (!course.source_gruppen_key && !course.ist_online) return null

  async function abgleichen() {
    setStatus('laedt')
    setMeldung(null)
    setEintrag(null)
    try {
      const res = await starteKursabfrageAbgleich({ dryRun: true })
      const a = (res.aenderungen || []).find((x) => x.id === course.id)
      const h = (res.hinweise || []).find((x) => x.kurs === course.id)
      if (a) {
        setEintrag(a)
        setStatus('fertig')
      } else {
        setMeldung(h ? h.hinweis : 'Stimmt mit der Kursabfrage überein.')
        setStatus('idle')
      }
    } catch (e) {
      setMeldung(e.message)
      setStatus('fehler')
    }
  }

  async function uebernehmen() {
    setStatus('laedt')
    try {
      const res = await starteKursabfrageAbgleich({ dryRun: false })
      if (!res.ok) throw new Error((res.fehler || []).map((f) => f.name + ': ' + f.fehler).join('; ') || 'Speichern fehlgeschlagen')
      if (onReload) await onReload()
      setEintrag(null)
      setStatus('idle')
      setMeldung('Übernommen. Anzahl, Ende und Preis wurden automatisch neu berechnet.')
    } catch (e) {
      setMeldung(e.message)
      setStatus('fehler')
    }
  }

  return (
    <div className={styles.terminDatenBox}>
      <button type="button" className={styles.link} onClick={abgleichen} disabled={status === 'laedt'}>
        {status === 'laedt' ? 'Prüfe …' : 'Mit Kursabfrage abgleichen'}
      </button>
      {meldung && <div style={{ fontSize: '12px', marginTop: '4px' }}>{meldung}</div>}
      {status === 'fertig' && eintrag && (
        <div style={{ fontSize: '12px', marginTop: '6px' }}>
          <div>Abweichung zur Kursabfrage: {beschreibeAenderung(eintrag)}</div>
          {eintrag.anzeige?.termine?.wegfallend?.length > 0 && (
            <div>Entfernen: {eintrag.anzeige.termine.wegfallend.map((d) => d.split('-').reverse().join('.')).join(', ')}</div>
          )}
          {eintrag.anzeige?.termine?.neu_dazu?.length > 0 && (
            <div>Hinzufügen: {eintrag.anzeige.termine.neu_dazu.map((d) => d.split('-').reverse().join('.')).join(', ')}</div>
          )}
          <button type="button" className={styles.calcButton} style={{ marginTop: '6px' }} onClick={uebernehmen}>
            Übernehmen
          </button>
        </div>
      )}
    </div>
  )
}
