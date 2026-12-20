-- =====================================================================
-- Rabattcodes für das Buchungstool (Stand 20.12.2026)
-- Einfügen: Supabase -> Projekt "Umfrage / WA Invites" -> SQL Editor
--           -> diese Datei komplett einfügen -> Run.
-- Rückgängig: 2026-12-20_rabattcodes_rueckgaengig.sql
--
-- Sicherheit:
-- - Die Tabelle rabattcodes ist für die Buchungsseite (anon) weder lesbar
--   noch beschreibbar. Lesen/Ändern nur mit Karos Login oder serverseitig.
-- - Ob ein Code gilt, entscheidet NUR die Datenbank: Beim Speichern einer
--   Buchung prüft der Trigger buchungen_rabatt_pruefen den eingegebenen
--   Code und überschreibt alles, was der Browser in die Rabatt-Spalten
--   schreiben wollte. Den Betrag berechnet danach die Netlify-Funktion
--   send-booking-emails mit dem Service-Key.
-- - Für die Live-Anzeige im Formular gibt rabattcode_pruefen nur
--   "gültig ja/nein, Prozent, Grund" zurück, nie die Liste der Codes.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Tabelle rabattcodes
-- ---------------------------------------------------------------------
create table if not exists public.rabattcodes (
  id uuid primary key default gen_random_uuid(),
  code text not null check (code ~ '^[A-Za-z0-9_-]{3,40}$'),
  prozent numeric(5,2) not null check (prozent > 0 and prozent <= 100),
  gueltig_von date,                 -- leer = ab sofort
  gueltig_bis date,                 -- leer = unbegrenzt, sonst einschließlich
  aktiv boolean not null default false,
  gilt_fuer text[],                 -- leer = alle Kursangebote, sonst course_types
  einmal_pro_email boolean not null default true,
  notiz text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (gueltig_von is null or gueltig_bis is null or gueltig_von <= gueltig_bis)
);

-- Groß/Klein egal: DANKE5 und danke5 sind derselbe Code.
create unique index if not exists rabattcodes_code_eindeutig on public.rabattcodes (upper(code));

alter table public.rabattcodes enable row level security;

drop policy if exists "Rabattcodes nur Karo" on public.rabattcodes;
create policy "Rabattcodes nur Karo" on public.rabattcodes
  for all to authenticated
  using ((auth.jwt() ->> 'email') = 'bauch.baby.beckenboden@gmail.com')
  with check ((auth.jwt() ->> 'email') = 'bauch.baby.beckenboden@gmail.com');

revoke all on public.rabattcodes from anon;

create or replace function public.rabattcodes_updated_at()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  new.code := upper(trim(new.code));
  return new;
end $$;

drop trigger if exists rabattcodes_updated_at on public.rabattcodes;
create trigger rabattcodes_updated_at before insert or update on public.rabattcodes
  for each row execute function public.rabattcodes_updated_at();

-- ---------------------------------------------------------------------
-- 2. Neue Spalten in buchungen
-- ---------------------------------------------------------------------
alter table public.buchungen
  add column if not exists rabatt_code_eingabe text,   -- was die Teilnehmerin eingetippt hat
  add column if not exists rabatt_code text,           -- geprüfter Code (nur wenn gültig)
  add column if not exists rabatt_prozent numeric(5,2),
  add column if not exists rabatt_status text,         -- gueltig, abgelaufen, bereits_genutzt, ...
  add column if not exists rabatt_betrag numeric(10,2),  -- tatsächlicher Abzug in Euro (0 = Kombi-Rabatt war günstiger)
  add column if not exists preis_berechnet numeric(10,2); -- Endpreis laut Server

create index if not exists buchungen_rabatt_code_idx on public.buchungen (rabatt_code) where rabatt_code is not null;

-- ---------------------------------------------------------------------
-- 3. Prüfung eines Codes für EINEN Kurs (intern)
-- Status: gueltig | unbekannt | inaktiv | noch_nicht_gueltig | abgelaufen
--         | nicht_fuer_kurs | einzelstunde | bereits_genutzt
-- "Einmal pro E-Mail" gilt pro Aktionszeitraum: gezählt werden nur
-- Buchungen mit diesem Code, deren Buchungsdatum im aktuellen Zeitraum
-- (gueltig_von bis gueltig_bis) liegt und bei denen der Code wirklich
-- etwas abgezogen hat (oder noch nicht berechnet ist).
-- ---------------------------------------------------------------------
create or replace function public.rabattcode_bewerten(p_code text, p_kurs_id uuid, p_email text)
returns table (code text, prozent numeric, status text)
language plpgsql stable security definer set search_path = public as $$
declare
  r public.rabattcodes%rowtype;
  k public.kurse%rowtype;
  heute date := (now() at time zone 'Europe/Berlin')::date;
begin
  select * into r from public.rabattcodes c where upper(c.code) = upper(trim(coalesce(p_code, '')));
  if not found then return query select null::text, null::numeric, 'unbekannt'; return; end if;
  if not r.aktiv then return query select r.code, null::numeric, 'inaktiv'; return; end if;
  if r.gueltig_von is not null and heute < r.gueltig_von then return query select r.code, null::numeric, 'noch_nicht_gueltig'; return; end if;
  if r.gueltig_bis is not null and heute > r.gueltig_bis then return query select r.code, null::numeric, 'abgelaufen'; return; end if;

  select * into k from public.kurse where id = p_kurs_id;
  if not found then return query select r.code, null::numeric, 'nicht_fuer_kurs'; return; end if;
  -- Nur für ganze Kurse: keine Karten, keine Einzelstunden
  if coalesce(k.ist_karte, false) or coalesce(k.termine, 0) < 2 then
    return query select r.code, null::numeric, 'einzelstunde'; return;
  end if;
  if r.gilt_fuer is not null and cardinality(r.gilt_fuer) > 0 and not (k.course_type = any (r.gilt_fuer)) then
    return query select r.code, null::numeric, 'nicht_fuer_kurs'; return;
  end if;

  if r.einmal_pro_email and exists (
    select 1 from public.buchungen b
    where lower(trim(b.email)) = lower(trim(coalesce(p_email, '')))
      and b.rabatt_code = r.code
      and b.rabatt_status = 'gueltig'
      and coalesce(b.rabatt_betrag, 1) > 0
      and b.created_at < now()  -- nicht die Zeilen der gerade laufenden Buchung (Kombi = 2 Zeilen)
      and (r.gueltig_von is null or (b.created_at at time zone 'Europe/Berlin')::date >= r.gueltig_von)
      and (r.gueltig_bis is null or (b.created_at at time zone 'Europe/Berlin')::date <= r.gueltig_bis)
  ) then
    return query select r.code, null::numeric, 'bereits_genutzt'; return;
  end if;

  return query select r.code, r.prozent, 'gueltig';
end $$;

revoke all on function public.rabattcode_bewerten(text, uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4. Live-Prüfung für das Buchungsformular (öffentlich aufrufbar)
-- p_kurs_ids: 1 Kurs (Einzelkurs) oder 2 Kurse (Kombikurs / Kurs-Paket).
-- Gültig nur, wenn der Code für ALLE gewählten Kurse gilt.
-- ---------------------------------------------------------------------
create or replace function public.rabattcode_pruefen(p_code text, p_kurs_ids uuid[], p_email text)
returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  kid uuid;
  e record;
  prozent numeric;
begin
  if p_code is null or length(trim(p_code)) = 0 or length(p_code) > 40 then
    return jsonb_build_object('gueltig', false, 'status', 'unbekannt');
  end if;
  if p_kurs_ids is null or cardinality(p_kurs_ids) not between 1 and 2 then
    return jsonb_build_object('gueltig', false, 'status', 'nicht_fuer_kurs');
  end if;
  foreach kid in array p_kurs_ids loop
    select * into e from public.rabattcode_bewerten(p_code, kid, p_email);
    if e.status <> 'gueltig' then
      return jsonb_build_object('gueltig', false, 'status', e.status);
    end if;
    prozent := e.prozent;
  end loop;
  return jsonb_build_object('gueltig', true, 'status', 'gueltig', 'prozent', prozent);
end $$;

revoke all on function public.rabattcode_pruefen(text, uuid[], text) from public;
grant execute on function public.rabattcode_pruefen(text, uuid[], text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. Trigger: Beim Speichern einer Buchung entscheidet der Server
-- Alles, was der Browser in die Rabatt-Spalten schreibt, wird ersetzt.
-- Nur der Service-Key (Netlify-Funktionen) darf die Werte setzen.
-- ---------------------------------------------------------------------
create or replace function public.buchungen_rabatt_pruefen()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  e record;
begin
  if coalesce(auth.role(), '') = 'service_role' then
    return new;
  end if;

  new.created_at := now();
  new.rabatt_code := null;
  new.rabatt_prozent := null;
  new.rabatt_status := null;
  new.rabatt_betrag := null;
  new.preis_berechnet := null;
  new.rabatt_code_eingabe := nullif(left(trim(coalesce(new.rabatt_code_eingabe, '')), 40), '');

  if new.rabatt_code_eingabe is not null then
    select * into e from public.rabattcode_bewerten(new.rabatt_code_eingabe, new.kurs_id, new.email);
    new.rabatt_status := e.status;
    if e.status = 'gueltig' then
      new.rabatt_code := e.code;
      new.rabatt_prozent := e.prozent;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists buchungen_rabatt_pruefen on public.buchungen;
create trigger buchungen_rabatt_pruefen before insert on public.buchungen
  for each row execute function public.buchungen_rabatt_pruefen();

-- Nachträglich ändern kann die Buchungsseite (anon) nichts: Updates sind per RLS gesperrt.

-- ---------------------------------------------------------------------
-- 6. Startwerte
-- DANKE5: aktiv, ab heute bis einschließlich 30.04.2027, alle Kurse, 1x pro E-Mail
-- DANKE10: angelegt, inaktiv
-- ---------------------------------------------------------------------
insert into public.rabattcodes (code, prozent, gueltig_von, gueltig_bis, aktiv, gilt_fuer, einmal_pro_email, notiz)
values
  ('DANKE5', 5, (now() at time zone 'Europe/Berlin')::date, '2027-04-30', true, null, true, 'Dankeschön-Aktion Winter 2026/27'),
  ('DANKE10', 10, null, null, false, null, true, 'Angelegt, noch nicht aktiv')
on conflict ((upper(code))) do nothing;

commit;

-- Kontrolle (optional, einzeln ausführen):
-- select code, prozent, gueltig_von, gueltig_bis, aktiv, einmal_pro_email from public.rabattcodes;
-- select public.rabattcode_pruefen('danke5', array[(select id from kurse where termine > 1 limit 1)], 'test@example.com');
