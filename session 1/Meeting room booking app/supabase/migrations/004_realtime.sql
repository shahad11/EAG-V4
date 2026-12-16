-- =====================================================================
-- 004_realtime.sql — send booking changes to Supabase Realtime.
-- Clients receive INSERT/UPDATE events for public.bookings and refetch.
-- Realtime respects RLS, so anon clients only get rows their SELECT policy allows.
-- =====================================================================

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'bookings'
  ) then
    alter publication supabase_realtime add table public.bookings;
  end if;
end;
$$;
