-- Update 13: remove applicant status tracking.
-- Paste into the Supabase SQL Editor and click Run (once).
--
-- Applicants can no longer look up their application with a code.
-- Applications still get an internal id behind the scenes, but nobody
-- outside the staff area can read anything about them.

drop function if exists public.check_application(text);
