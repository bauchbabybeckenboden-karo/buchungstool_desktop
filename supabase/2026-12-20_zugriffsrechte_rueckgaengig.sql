-- =====================================================================
-- RÜCKGÄNGIG: Zugriffsrechte (2026-12-20_zugriffsrechte.sql)
-- Stellt den alten Zustand her: jede angemeldete Person darf wieder alles.
-- =====================================================================

begin;

drop policy if exists "Buchungen nur Karo einsehbar" on public.buchungen;
drop policy if exists "Buchungen nur Karo aenderbar" on public.buchungen;
drop policy if exists "Buchungen nur Karo loeschbar" on public.buchungen;
create policy "Buchungen nur fuer authenticated einsehbar" on public.buchungen for select to authenticated using (true);
create policy "Buchungen nur fuer authenticated aenderbar" on public.buchungen for update to authenticated using (true) with check (true);
create policy "Buchungen nur fuer authenticated loeschbar" on public.buchungen for delete to authenticated using (true);

drop policy if exists "Kurse nur Karo bearbeitbar" on public.kurse;
create policy "Kurse nur fuer authenticated bearbeitbar" on public.kurse for all to authenticated using (true) with check (true);

drop policy if exists "Kurs-Pakete nur Karo bearbeitbar" on public.kurs_pakete;
create policy "Kurs-Pakete nur fuer authenticated bearbeitbar" on public.kurs_pakete for all to authenticated using (true) with check (true);

drop function if exists public.ist_karo();

commit;
