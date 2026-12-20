-- Rückgängig für 2026-12-20_papierkorb.sql
-- Entfernt nur die Trigger und die Funktion. Die Tabelle papierkorb mit allen
-- gesicherten Daten BLEIBT erhalten (nichts wird endgültig gelöscht).
-- Wer sie wirklich loswerden will: drop table public.papierkorb;  (danach sind die Kopien weg)

drop trigger if exists buchungen_papierkorb_sichern on public.buchungen;
drop trigger if exists kurse_papierkorb_sichern on public.kurse;
drop trigger if exists kurs_pakete_papierkorb_sichern on public.kurs_pakete;
drop function if exists public.in_papierkorb();
