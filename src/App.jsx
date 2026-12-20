import { useEffect, useState } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import Admin from './pages/Admin.jsx'
import AlleKurse from './pages/AlleKurse.jsx'
import AchtsamZeit from './pages/AchtsamZeit.jsx'
import Booking from './pages/Booking.jsx'
import Login from './pages/Login.jsx'
import SetNewPassword from './pages/SetNewPassword.jsx'
import { supabase } from './supabase.js'

function AdminGate() {
  const [session, setSession] = useState(undefined) // undefined = wird geladen
  const [recovery, setRecovery] = useState(false)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data: listener } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (event === 'PASSWORD_RECOVERY') setRecovery(true)
      setSession(newSession)
    })
    return () => listener.subscription.unsubscribe()
  }, [])

  if (session === undefined) return null // kurzer Ladezustand
  if (recovery) return <SetNewPassword onDone={() => setRecovery(false)} />
  if (!session) return <Login />
  return <Admin />
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/admin" replace />} />
      <Route path="/admin" element={<AdminGate />} />
      {/* Allgemeine Übersicht aller Kursarten, z.B. fuer eine eigene "Kurse"-Seite */}
      <Route path="/kurse" element={<AlleKurse />} />
      {/* Wird pro Website-Seite eingebettet, z.B. /kurse/mamafit fuer bauch-baby-beckenboden.de/mamafit/ */}
      {/* AchtsamZeit: Anfrage für einen Gruppen-Einzeltermin (kein Kurs, siehe AchtsamZeit.jsx) */}
      <Route path="/kurse/achtsamzeit" element={<AchtsamZeit />} />
      <Route path="/kurse/:courseTypeSlug" element={<Booking />} />
    </Routes>
  )
}
