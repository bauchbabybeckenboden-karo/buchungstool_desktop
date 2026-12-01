// Startet den Abgleich mit der Kursabfrage auf dem Server
// (netlify/functions/kursabfrage-jetzt.mjs). Der Browser schickt nur das
// Anmelde-Token mit; geprüft und geschrieben wird ausschließlich dort.
// dryRun = true: nur anzeigen, was sich ändern würde.
import { supabase } from './supabase.js'

export async function starteKursabfrageAbgleich({ dryRun }) {
  const { data } = await supabase.auth.getSession()
  const token = data?.session?.access_token
  if (!token) throw new Error('Bitte neu einloggen.')
  let res
  try {
    res = await fetch('/.netlify/functions/kursabfrage-jetzt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ dryRun: !!dryRun }),
    })
  } catch (e) {
    throw new Error('Server nicht erreichbar: ' + e.message)
  }
  const json = await res.json().catch(() => ({}))
  if (!res.ok && !json.aenderungen) throw new Error(json.fehler || 'Fehler ' + res.status)
  return json
}

// Kurze Beschreibung einer Änderung für die Anzeige
export function beschreibeAenderung(a) {
  const d = (iso) => (iso || '').split('-').reverse().join('.')
  const teile = []
  if (a.anzeige?.zuordnung) teile.push(`Kursstart in der Kursabfrage verschoben (${d(a.anzeige.zuordnung.alt)} → ${d(a.anzeige.zuordnung.neu)})`)
  if (a.anzeige?.termine) teile.push(`Termine ${a.anzeige.termine.alt} → ${a.anzeige.termine.neu}`)
  if (a.anzeige?.start_ende) teile.push(`Zeitraum ${a.anzeige.start_ende.neu.split(' bis ').map(d).join(' bis ')}`)
  if (a.anzeige?.preis) teile.push(`Preis ${a.anzeige.preis.alt} → ${a.anzeige.preis.neu} Euro`)
  if (a.anzeige?.uhrzeit) teile.push(`Uhrzeit ${a.anzeige.uhrzeit.alt || '-'} → ${a.anzeige.uhrzeit.neu}`)
  if (a.anzeige?.ausgefallen) teile.push('Ausfälle angepasst')
  return teile.join(' · ')
}
