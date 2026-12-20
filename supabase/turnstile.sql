-- Run this AFTER the submit-application Edge Function is deployed.
-- From now on applications can only be submitted through that function,
-- which checks the Cloudflare Turnstile verification first.
revoke execute on function public.submit_application(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.submit_application(bigint, jsonb) to service_role;
