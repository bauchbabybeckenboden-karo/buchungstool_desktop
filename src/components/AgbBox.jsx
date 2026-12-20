// AGB direkt im Formular aufklappen statt in einem neuen Fenster (keine Pop-ups,
// und die Eingaben im Formular bleiben erhalten).
export const AGB_URL = 'https://bauch-baby-beckenboden.de/kontakt-faq/agb/'

// Link im Text der Checkbox. preventDefault, damit der Tipp nicht die Checkbox umschaltet.
export function AgbLink({ offen, setOffen }) {
  return (
    <a
      href={AGB_URL}
      onClick={(e) => { e.preventDefault(); setOffen(!offen) }}
      aria-expanded={offen}
    >
      AGB
    </a>
  )
}

export function AgbRahmen({ offen, setOffen }) {
  if (!offen) return null
  return (
    <div style={{ margin: '4px 0 16px' }}>
      <iframe
        src={AGB_URL}
        title="AGB"
        style={{ width: '100%', height: 420, border: '1px solid #c4a0a0', borderRadius: 8, background: '#fff' }}
      />
      <button type="button" onClick={() => setOffen(false)} style={{ marginTop: 6, background: 'none', border: 0, color: '#8b6464', textDecoration: 'underline', cursor: 'pointer', padding: 0, fontSize: 14 }}>
        AGB schließen
      </button>
    </div>
  )
}
