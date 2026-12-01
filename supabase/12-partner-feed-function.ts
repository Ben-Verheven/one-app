// @ts-nocheck
// partner-feed — hands Mark's Place's project descriptions to another app,
// one that lives in another repository and another Supabase project.
//
// Mark asked (2026-12-01) for the descriptions and what is known of them
// (venue, dates, every earlier copy) and for none of his own answers: not
// Marked or Binned, not Why, not his leads. So the feed never reads those
// columns, and it also chooses its entries by its own rule instead of the
// copier's: the copier keeps an old entry, or one offering expertise, when
// Mark has Marked it or made it a lead, so passing on whatever is not put
// away would let the other app read his Marked off what survives. Here an
// entry is in when it has been copied, seeks partners or says neither, and
// is younger than two months, whatever Mark thinks of it.
//
// One caller: the other app's server, carrying the password made by
// 11-partner-feed.sql in the header x-feed-token. Paste all of this into
// Supabase → Edge Functions → new function named partner-feed → Code →
// Deploy, and turn "Verify JWT" off for it: the other app holds no key of
// this project, and the password is checked here instead.
//
// What it answers, to a GET:
//   ?ids=1                  every entry now in the feed, as { id, page_hash }:
//                           one the other app has and this list lacks is
//                           gone (put away, or turned two months old)
//   ?since=<ISO time>       the entries copied or gone from their site since
//                           then, whole; leave it out for all of them
//   &after=<id>&limit=<n>   the next page: each answer carries `next`, null
//                           on the last page; limit 1–200, 100 if not given

import { createClient } from "npm:@supabase/supabase-js@2";

const db = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

const FEED_VERSION = 1;
const MAX_AGE_MONTHS = 2;    // as the copier's: older entries are not passed on

// The copied columns only. Mark's own (opened_at, verdict, why, decided_at)
// are left out here, at the source, so no later change to the answer below
// can send them by accident.
const COLS = "id,site,ext_id,url,kind,contact,org,country,topic,keywords,posted,list_text,fields,page_text,page_hash,first_seen,last_seen,fetched_at,changed_at,removed_at";

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function oldDay() {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - MAX_AGE_MONTHS);
  return d.toISOString().slice(0, 10);
}

// The feed's own rule for which entries are in; see the head of the file.
// Age is judged as the copier's putAwayOld judges it: the site's posted day,
// or the day the copier first saw it where the site gives none.
function inFeed(q) {
  const day = oldDay();
  return q.eq("before_watch", false)
    .not("fetched_at", "is", null)
    .or("kind.is.null,kind.neq.offers")
    .or(`posted.gt."${day} 99",and(posted.is.null,first_seen.gte."${day}T23:59:59Z")`);
}

async function all(q) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q().range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

Deno.serve(async (req) => {
  try {
    const { data: sec } = await db.from("partner_feed_secret").select("token").eq("id", 1).single();
    const given = req.headers.get("x-feed-token");
    if (!sec?.token || !given || given !== sec.token) return json({ error: "not allowed" }, 401);

    const p = new URL(req.url).searchParams;
    const exported_at = new Date().toISOString();

    if (p.get("ids")) {
      const ids = await all(() => inFeed(db.from("partner_entries").select("id,page_hash")).order("id"));
      return json({ feed_version: FEED_VERSION, exported_at, ids });
    }

    const limit = Math.min(200, Math.max(1, Number(p.get("limit")) || 100));
    let q = inFeed(db.from("partner_entries").select(COLS)).order("id").limit(limit + 1);
    const since = p.get("since");
    if (since) {
      if (isNaN(Date.parse(since))) return json({ error: "since is not a time" }, 400);
      const t = new Date(since).toISOString();
      q = q.or(`fetched_at.gte."${t}",removed_at.gte."${t}"`);
    }
    if (p.get("after")) q = q.gt("id", p.get("after"));
    const { data: rows, error } = await q;
    if (error) throw error;
    const more = rows.length > limit;
    const page = more ? rows.slice(0, limit) : rows;

    const { data: sites, error: e2 } = await db.from("partner_sites").select("id,name,call,platform,list_url");
    if (e2) throw e2;
    const venue = new Map(sites.map((s) => [s.id, s]));

    const earlier = new Map();
    if (page.length) {
      const { data: vers, error: e3 } = await db.from("partner_entry_versions")
        .select("entry_id,fields,page_text,copied_at,saved_at")
        .in("entry_id", page.map((e) => e.id)).order("saved_at", { ascending: false });
      if (e3) throw e3;
      for (const v of vers) {
        if (!earlier.has(v.entry_id)) earlier.set(v.entry_id, []);
        earlier.get(v.entry_id).push({ copied_at: v.copied_at, saved_at: v.saved_at, fields: v.fields, page_text: v.page_text });
      }
    }

    const entries = page.map((e) => ({
      id: e.id,
      ext_id: e.ext_id,
      url: e.url,
      kind: e.kind,
      venue: venue.get(e.site) ?? { id: e.site },
      summary: {
        contact: e.contact, org: e.org, country: e.country, topic: e.topic, keywords: e.keywords,
        posted: e.posted,
        // The PtJ sites give German time, b2match UTC, the others no time.
        posted_timezone: venue.get(e.site)?.platform === "ptj" ? "Europe/Berlin"
          : venue.get(e.site)?.platform === "b2match" ? "UTC" : null,
        list_text: e.list_text,
      },
      fields: e.fields,
      page_text: e.page_text,
      page_hash: e.page_hash,
      history: {
        first_seen: e.first_seen, last_seen: e.last_seen, fetched_at: e.fetched_at,
        changed_at: e.changed_at, removed_at: e.removed_at,
        earlier_copies: earlier.get(e.id) ?? [],
      },
    }));

    return json({ feed_version: FEED_VERSION, exported_at, entries, next: more ? page[page.length - 1].id : null });
  } catch (err) {
    return json({ error: String(err?.message ?? err) }, 500);
  }
});
