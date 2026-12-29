# Pine Hill Resorts Careers

Job listings and applications for Pine Hill Resorts (Pine Hill Ski Resort and Independence Peak).
The site is static (GitHub Pages) and stores listings, applications and staff accounts in Supabase.

## Pages
- `index.html`: open job listings
- `job.html?id=N`: one listing with its application form
- `status.html`: applicants check their status with the tracking code they got after applying
- `staff.html`: staff sign-in and dashboard

## Staff ranks
- **Site manager**: everything, plus deleting job listings and creating/removing admin accounts.
- **Admin**: create, edit, close and reopen listings; read, accept, deny and delete all applications; create Staff-rank accounts and assign them to listings.
- **Staff** (called "reader" in the database): read, accept and deny applications only for the listings they are assigned to.

## Setup
1. In Supabase, open SQL Editor, paste all of `supabase/setup.sql` and run it.
2. Run the bootstrap line at the bottom of that file with your own username and password to create the site manager.
3. In Supabase → Authentication → Sign In / Providers, turn off "Allow new users to sign up". Staff accounts are created from the staff dashboard.
4. Cloudflare Turnstile: deploy `supabase/functions/submit-application` (Verify JWT off, secret `TURNSTILE_SECRET_KEY`), turn on CAPTCHA (Turnstile) under Authentication → Attack Protection, then run `supabase/turnstile.sql`.
5. Run `supabase/update-2-staff-profiles.sql` (profile pictures, forced password change, checkbox questions, Lift Operator listing).
6. Run `supabase/update-3-accepted-and-closing.sql` (closing dates, Roblox/Discord question tags for the Accepted tab).
7. Run `supabase/update-4-password-flag-fix.sql`.
8. Run `supabase/update-5-blacklist.sql`, then redeploy the submit-application Edge Function.
9. Run `supabase/update-6-blacklist-reason.sql`, then redeploy the submit-application Edge Function.

10. Run `supabase/update-7-roster.sql`, then the starting-roster import (kept out of this public repo because it lists Discord IDs).
11. Discord bot for radio-tag nicknames: deploy `supabase/functions/discord-nickname` (Verify JWT off) with secrets `DISCORD_BOT_TOKEN` and `DISCORD_GUILD_ID`. The bot needs the Manage Nicknames permission and its role must be above the staff roles.
12. Run `supabase/update-8-clock-in.sql`, deploy `supabase/functions/clock-in` (Verify JWT off, secret `CLOCKIN_SECRET`), and put `roblox/ClockIn.server.lua` in the game's ServerScriptService with the same secret.
13. Run `supabase/update-9-applicant-dms.sql` and redeploy the discord-nickname Edge Function (it also DMs applicants).
14. Run `supabase/update-10-job-headers.sql` (job header photos).
15. **Currently online bar:** run `supabase/update-11-online-now.sql` in the SQL Editor. Staff pages then show who is signed in at the top (someone drops off about a minute after they close the page).
16. **Site controls:** run `supabase/update-12-site-theme.sql`. The site manager then gets a Site controls tab with the New Year's 2027 mode (`theme.js` loads `newyear.css` and `newyear.js` only while it is on).

`config.js` holds the Supabase project URL and publishable key (safe to be public; never put a secret key there).
