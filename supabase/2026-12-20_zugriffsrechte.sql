-- =====================================================================
-- Zugriffsrechte schärfen (Stand 20.12.2026)
-- Einfügen: Supabase -> Projekt "Umfrage / WA Invites" -> SQL Editor -> Run.
-- Rückgängig: 2026-12-20_zugriffsrechte_rueckgaengig.sql
--
-- Bisher durfte JEDE angemeldete Person (authenticated) alle Buchungen
-- lesen, ändern und löschen sowie Kurse und Pakete bearbeiten. Ab jetzt
-- nur noch Karos Login. Für Karo ändert sich nichts.
-- Unverändert bleiben:
-- - Buchungsseite (anon): Kurse/Pakete lesen, Buchungen absenden
-- - Netlify-Funktionen und Apps Script (Service-Key, nicht von RLS betroffen)
--
-- Weitere Person mit Login? Dann ihre Adresse in der Funktion ist_karo()
-- ergänzen, z.B.:  in ('bauch.baby.beckenboden@gmail.com', 'neue@adresse.de')
-- =====================================================================

begin;

create or replace function public.ist_karo()
returns boolean language sql stable set search_path = public as $$
  select coalesce(lower(auth.jwt() ->> 'email'), '') in ('bauch.baby.beckenboden@gmail.com')
$$;

-- buchungen
drop policy if exists "Buchungen nur fuer authenticated einsehbar" on public.buchungen;
drop policy if exists "Buchungen nur fuer authenticated aenderbar" on public.buchungen;
drop policy if exists "Buchungen nur fuer authenticated loeschbar" on public.buchungen;
create policy "Buchungen nur Karo einsehbar" on public.buchungen for select to authenticated using (public.ist_karo());
create policy "Buchungen nur Karo aenderbar" on public.buchungen for update to authenticated using (public.ist_karo()) with check (public.ist_karo());
create policy "Buchungen nur Karo loeschbar" on public.buchungen for delete to authenticated using (public.ist_karo());
-- "Buchungen oeffentlich einreichbar" (insert) bleibt unverändert.

-- kurse
drop policy if exists "Kurse nur fuer authenticated bearbeitbar" on public.kurse;
create policy "Kurse nur Karo bearbeitbar" on public.kurse for all to authenticated using (public.ist_karo()) with check (public.ist_karo());
-- "Kurse oeffentlich lesbar" bleibt unverändert.

-- kurs_pakete
drop policy if exists "Kurs-Pakete nur fuer authenticated bearbeitbar" on public.kurs_pakete;
create policy "Kurs-Pakete nur Karo bearbeitbar" on public.kurs_pakete for all to authenticated using (public.ist_karo()) with check (public.ist_karo());
-- "Kurs-Pakete oeffentlich lesbar" bleibt unverändert.

commit;
