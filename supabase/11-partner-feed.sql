-- Mark's Place's feed — the password another app shows to collect the
-- project descriptions from partner-feed (12-partner-feed-function.ts).
--
-- Paste all of this into Supabase → SQL Editor → New query → Run. Safe to
-- run twice: the password is made once and kept. The last line shows it;
-- it goes to the other app's Supabase as a secret there, and nowhere else,
-- since this repository is public.
--
-- Mark asked (2026-12-01) for the descriptions alone to go to another app,
-- in another repository and another Supabase project: not his Marked and
-- Binned, his Why or his leads. The password opens the feed and nothing
-- more; it is not a login and reads no table itself.

create table if not exists partner_feed_secret (
  id    integer primary key default 1 check (id = 1),
  token text not null default md5(random()::text || clock_timestamp()::text) || md5(random()::text)
);
insert into partner_feed_secret (id) values (1) on conflict (id) do nothing;

-- No login may read it, Mark's included: only the server's own key, which
-- the feed runs with. Rules on and no policy means nobody through the API.
alter table public.partner_feed_secret enable row level security;
revoke all on public.partner_feed_secret from anon, authenticated;

-- A new password, should the old one ever leak: run this line alone, then
-- give the other app the new one.
--   update partner_feed_secret set token = md5(random()::text || clock_timestamp()::text) || md5(random()::text) where id = 1;

select token as password_for_the_other_app from partner_feed_secret where id = 1;
