-- =====================================================================
-- RÜCKGÄNGIG: Rabattcodes (2026-12-20_rabattcodes.sql)
-- Achtung: Löscht die Tabelle rabattcodes und die Rabatt-Spalten in
-- buchungen samt Inhalt. Vorher ggf. sichern:
--   select * from public.rabattcodes;
--   select id, email, rabatt_code, rabatt_betrag, preis_berechnet from public.buchungen where rabatt_code_eingabe is not null;
-- =====================================================================

begin;

drop trigger if exists buchungen_rabatt_pruefen on public.buchungen;
drop function if exists public.buchungen_rabatt_pruefen();
drop function if exists public.rabattcode_pruefen(text, uuid[], text);
drop function if exists public.rabattcode_bewerten(text, uuid, text);

drop index if exists public.buchungen_rabatt_code_idx;
alter table public.buchungen
  drop column if exists rabatt_code_eingabe,
  drop column if exists rabatt_code,
  drop column if exists rabatt_prozent,
  drop column if exists rabatt_status,
  drop column if exists rabatt_betrag,
  drop column if exists preis_berechnet;

drop table if exists public.rabattcodes;
drop function if exists public.rabattcodes_updated_at();

commit;
