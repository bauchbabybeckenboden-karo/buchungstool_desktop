-- Papierkorb: nichts wird mehr endgültig gelöscht (Stand 20.12.2026)
--
-- Wird eine Buchung, ein Kurs oder ein Kurs-Paket gelöscht (auch über das
-- Buchungstool oder automatisch mitgelöscht, z. B. Buchungen eines gelöschten
-- Kurses), landet vorher eine vollständige Kopie in der Tabelle "papierkorb".
-- Die bestehende Tabelle buchungen_papierkorb bleibt unverändert.
--
-- Reihenfolge: NACH 2026-12-20_zugriffsrechte.sql ausführen (nutzt ist_karo()).
-- Rückgängig: 2026-12-20_papierkorb_rueckgaengig.sql
--
-- Wiederherstellen (Beispiel Buchung, die ID steht in der Spalte datensatz_id):
--   insert into public.buchungen
--   select * from jsonb_populate_record(null::public.buchungen,
--     (select daten from public.papierkorb where tabelle = 'buchungen' and datensatz_id = 'ID-HIER'
--      order by geloescht_am desc limit 1));
-- Bei Kursen erst den Kurs (tabelle = 'kurse'), dann seine Buchungen wiederherstellen.

create table if not exists public.papierkorb (
  id bigint generated always as identity primary key,
  tabelle text not null,
  datensatz_id uuid,
  daten jsonb not null,
  geloescht_am timestamptz not null default now(),
  geloescht_von text
);
create index if not exists papierkorb_tabelle_id on public.papierkorb (tabelle, datensatz_id);

alter table public.papierkorb enable row level security;
revoke all on public.papierkorb from anon;
drop policy if exists "Papierkorb nur Karo lesen" on public.papierkorb;
create policy "Papierkorb nur Karo lesen" on public.papierkorb
  for select to authenticated using (public.ist_karo());
-- Kein insert/update/delete für Browser: geschrieben wird nur vom Trigger.

create or replace function public.in_papierkorb()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.papierkorb (tabelle, datensatz_id, daten, geloescht_von)
  values (tg_table_name, old.id, to_jsonb(old),
          coalesce(auth.jwt() ->> 'email', current_user));
  return old;
end;
$$;
revoke all on function public.in_papierkorb() from public, anon, authenticated;

drop trigger if exists buchungen_papierkorb_sichern on public.buchungen;
create trigger buchungen_papierkorb_sichern
  before delete on public.buchungen
  for each row execute function public.in_papierkorb();

drop trigger if exists kurse_papierkorb_sichern on public.kurse;
create trigger kurse_papierkorb_sichern
  before delete on public.kurse
  for each row execute function public.in_papierkorb();

drop trigger if exists kurs_pakete_papierkorb_sichern on public.kurs_pakete;
create trigger kurs_pakete_papierkorb_sichern
  before delete on public.kurs_pakete
  for each row execute function public.in_papierkorb();
