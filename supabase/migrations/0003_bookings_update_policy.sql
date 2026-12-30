-- =====================================================================
--  0003_bookings_update_policy.sql  (MD-38)
-- =====================================================================
--
--  Lets a venue owner confirm or decline bookings at their own venue.
--
--  bookings had RLS enabled with only a SELECT policy, so the dashboard's
--  UPDATE matched zero rows. Postgres does not treat that as an error, so
--  the app reported success while nothing changed.
--
--  RLS decides which ROWS may be updated, not which COLUMNS. On its own the
--  policy would also let an owner rewrite booked_by, the times or the notes
--  of a booking, so UPDATE is additionally narrowed to the status column.
--  If a later feature needs to edit another column, extend the GRANT below.
--
--  service_role is untouched, so the seeder still has full access.
--
--  Safe to re-run, and safe on a project holding real data: it changes
--  permissions only, no rows.
-- =====================================================================

BEGIN;

DROP POLICY IF EXISTS "Venue owners can update their bookings" ON public.bookings;
CREATE POLICY "Venue owners can update their bookings" ON public.bookings
  FOR UPDATE TO authenticated
  USING (
    venue_id IN (SELECT id FROM public.venues WHERE owner_id = auth.uid())
  )
  WITH CHECK (
    venue_id IN (SELECT id FROM public.venues WHERE owner_id = auth.uid())
  );

REVOKE UPDATE ON public.bookings FROM anon, authenticated;
GRANT UPDATE (status) ON public.bookings TO authenticated;

COMMIT;

-- Verify the policy: should return one row, cmd = UPDATE.
--   SELECT policyname, cmd, roles FROM pg_policies
--   WHERE schemaname = 'public' AND tablename = 'bookings' AND cmd = 'UPDATE';
--
-- Verify the grant: should return exactly one row, status.
--   SELECT column_name FROM information_schema.column_privileges
--   WHERE table_schema = 'public' AND table_name = 'bookings'
--     AND grantee = 'authenticated' AND privilege_type = 'UPDATE';
