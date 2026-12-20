# Cosmic content freshness

A published read goes through the Next.js instance cache, the shared regional cache on Vercel, and finally the Cosmic CDN. No background job is needed to keep these caches warm. A valid change event expires matching tags in both Next.js caches. The next read loads the content. A browser with a page already open may need to navigate or refresh.

## What refreshes and when

| Data | Shared cache revalidation | Hard expiry |
| --- | ---: | ---: |
| Navigation, social links, taxonomies, hosts, takeovers, homepage, editorial, videos, forms, contact information, and legal pages | 24 hours | 48 hours |
| Episode detail with a nonblank player and a broadcast date at least seven UTC days ago | 24 hours | 48 hours |
| Nonempty date-capped related cards, and date-capped lists where every show is at least seven days old and playable | 24 hours | 48 hours |
| Other episodes, including recent shows, missing audio, empty lists, and search | 1 hour | 2 hours |
| Schedule templates | 15 minutes | 1 hour |
| Unknown types and mixed lookups by ID | 5 minutes | 1 hour |

These are fallback intervals after a missed notification. Next.js can serve stale content during background refresh. An instance checks the shared tier on demand after five minutes for daily content and one minute otherwise. Neither interval guarantees a maximum age across layers. Eviction, deployment, a different region, or a changed query can cause an earlier miss.

The live player still selects the current slot using the clock. It refreshes at the known handover, when the tab becomes visible, and after 15 visible minutes for unexpected changes. With no reliable end time or after an error it checks again in two minutes. The optional `NEXT_PUBLIC_LIVE_CURRENT_POLL_MS` overrides the interval. Audio playback and the metadata socket are independent.

The public transport sends `status=published` and `use_cache=true`. The fetch option `cache: 'no-store'` keeps Next.js from adding a separate fetch cache. Draft previews, identity checks, and jobs that must inspect unpublished data bypass the shared public cache. A member or session webhook leaves the public catalogue alone. An episode edit leaves the three depth-zero search filters warm.

## What an edit invalidates

- An episode change with both an ID and a slug expires lists, schedule data, homepage data, and the affected detail. The ID covers a cached page under a previous slug. The new slug covers a cached miss before publication. When either value is absent, all episode details expire.
- Shallow episode and host directory reads declare the linked tags their fields and filters depend on. When adding a relationship, update `relationshipTags` in the same change. Omit it to use broad relationship invalidation for unknown or deep projections.
- A linked host or genre edit refreshes affected kinds of reads. A homepage or navigation edit leaves episode search and individual archive details warm. A manual `episodes` purge still covers both lists and details.
- The RadioCult schedule is sorted when its shared entry is filled. The live endpoint selects the active show after the read and looks up fallback links against a tagged Cosmic list. There is no separate timer for a missing link. A tab already open still needs its next metadata refresh.

## Shared episode reads

Host profiles and unfiltered host title searches each use a separate published directory sorted by creation date. This keeps biographies and images out of search. Both refresh on host edits, including creation, deletion, and renames. Location changes refresh profiles. Genre changes refresh both. An episode edit leaves both warm. A directory at the 1,000-row cap or shorter than its reported total falls back to a targeted Cosmic read. Filtered searches and missing cursor IDs also use Cosmic directly.

The dashboard and paginated host cards opt into `view=card`. Existing JSON clients retain the full relationship fields by default. Five- and ten-show recommendations use the same ten candidates for an identical filter. Individual favourites, session data, and the combined response stay outside the shared content cache.

Host pages share one ascending list of published future episodes. If it reaches 100 rows, falls short of the reported total, or contains unresolved host references, the server asks Cosmic for that host directly. Host archives still have separate pages. Episode cards request link fields and host artwork, detail pages also request Instagram handles, and the JSON APIs retain their full relationships.

The calendar and player share a query covering yesterday and the seven London calendar days starting today. Only the player considers yesterday's overnight shows. It caches the compiled start and end times locally for 60 seconds between refreshes, with webhook invalidation. The clock comparison runs on every request that reaches the handler.

## Production webhook

The production bucket already has an objects webhook. Check it before adding another.

1. Ensure `REVALIDATION_SECRET` is configured in the production deployment.
2. In Cosmic, open Settings → Webhooks. The destination is `https://www.worldwidefm.net/api/revalidate`. The bare domain redirects to www and can lose the authorization header.
3. Select created, edited, and deleted events. Leave object types unrestricted to cover relationships. Include `id`, `type`, and `slug` if restricting payload properties.
4. Set the `Authorization` header to `Bearer <REVALIDATION_SECRET>`. Keep the secret out of URLs.
5. For an approved edit, check for a successful POST in Vercel and verify both the edited page and any linked page. Use test content in a preview environment for creation and deletion checks. An HTTP 200 alone does not establish which object changed or what the CDN returned.

[Cosmic documents fire-and-forget delivery without retries](https://www.cosmicjs.com/learn/rest-api-integrations-and-webhooks). API writes must request webhook delivery explicitly, so application writes also invalidate tags directly. The webhook does not run the weekly show job, migrate media, or publish a pending Mixcloud archive.

## Verification and costs

After a production build, run `bun run test:cosmic-cache`. This starts one local Next.js server with intercepted Cosmic requests. It verifies concurrent fills, warm reads, account events, targeted filter invalidation, renames, and the episode page and live link across creation and deletion. It does not exercise cross-region propagation or vendor billing.

Compare equal traffic windows using the structured `cosmic.read` events grouped by operation, fingerprint, status, and attempt. Each event is an outbound attempt on the public transport. The `cdn` field records a hit if any hop in the Cosmic X-Cache header reports HIT, a miss for MISS alone, and unknown otherwise. It does not cover jobs or member SDK calls, and does not tell you whether Cosmic billed a cached read. Check Cosmic usage and Vercel Runtime Cache units alongside these counts before adding another provider.

[Cosmic webhooks](https://www.cosmicjs.com/docs/api/webhooks) · [Cosmic object reads](https://www.cosmicjs.com/docs/api/objects) · [Cosmic pricing](https://www.cosmicjs.com/pricing) · [Vercel Runtime Cache](https://vercel.com/docs/runtime-cache)
