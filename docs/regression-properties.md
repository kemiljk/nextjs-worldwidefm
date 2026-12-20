# Performance and regression evidence

The comparison baseline is `2bc1504`. Run `bun run test` for the isolated suites, `bun run test:uploads` for the HTTP transfer tests, and `bun run verify:upload-master` for the state model. Run `node scripts/benchmark.mjs` under Node 26 in both trees using the same script. Check the output digests before comparing times.

## Reproducible counterexamples

| Consumer | Reproduction | Expected and observed before the change |
| --- | --- | --- |
| A listener planning around a short broadcast | Format a 15-minute London slot at noon on 4 November 2026. | It should end at 12:15. Parsing the minute count again as hours showed 03:00 the next day. |
| A listener choosing between schedule entries | Merge two versions of the same broadcast on the same date at `9:00` and `09:00` with different modification times. | One slot should contain the newest version. Different padding produced two entries. |
| A DJ editing a tracklist | Save and reopen a title containing literal `<Live Edit>` and `&amp;`. | Literal text should survive. Treating it as HTML lost the edit label or decoded the entity. |
| An operator recovering a master upload | In the upload coordinator fixture, let both destinations succeed and return HTTP 200 with `{}` from the archive PATCH. | Cleanup should wait for confirmation. The old flow attempted cleanup without an explicit success response, putting the recovery copy at risk. |
| An editor relying on the weekly media backup | In the media fixture, omit the optional Imgix URL on the file and an unrelated record. Include one record without artwork. | Only matching files should change. Two absent fields compared equal and caused unrelated updates in the mock. No production records were changed in this test. |
| A station operator paying for repeated archive traffic | Send ten concurrent and ten sequential identical requests to each of the live-link and episode-ID endpoints using the isolated production fixture. | Identical published results should be reusable. Each endpoint previously made 20 outbound reads. Each now makes one, stays warm on an account event, and fetches a new revision on an episode event. |
| A listener opening the player after midnight | In the weekly schedule fixture, start a one-hour show at 23:30 London time on 31 December 2026. Ask for the current show at 00:10 on 1 January, then at 00:30. Repeat with a July date and with a weekly override. | The programme link should remain available until 00:30. The previous lookup discarded the prior day at midnight and returned no scheduled show while it was still on air. |

## Bounded checks and arguments

- **London wall time.** For the modern GMT/BST model, the only UTC candidates for wall time W are W and W minus one hour. If W round-trips it is the latest valid candidate, including the autumn fold. Otherwise the observed offset at W is one hour and the correction tries the only remaining candidate. When both fail there is no corresponding instant. The suite checks 14,400 minute positions on the two transition mornings each year from 2000 through 2039. This argument assumes those two offsets.
- **Schedule order.** Addition by a fixed weekday offset modulo seven has subtraction by that offset as its inverse. Each rotation therefore visits every weekday once. The suite checks all 128 subsets under all seven rotations, plus all 1,440 possible start minutes against a one-hour placeholder.
- **Cache identity.** Membership in an array of strings is unchanged by sorting or removing duplicates. Complementing that predicate preserves the equality for exclusion. Other arrays keep their order. The tests distinguish buckets, depths, pages, and sort options and exercise a 100-reader failure with one shared retry.
- **Upcoming shows.** Given a complete ordered list with resolved host IDs, filtering it by host membership and taking the first eight preserves order and includes each co-hosted episode once. The generated test varies host arrays and limits. A truncated page or unresolved relationship requires a direct query because the omitted rows could contain the next show.
- **Ranked related episodes.** For distinct IDs in a stable order, removing the current ID from the first n + 1 entries removes at most one. If the list is shorter it already contains all candidates. Otherwise its surviving prefix contains the first n eligible entries. The generated tests compare this result with filtering the complete list before truncation.
- **Title matching.** For the same tokens, if every token occurs in a suffix of a line, every token occurs in that line. The reverse follows by taking the whole line as the suffix. Checking the conjunction once per line preserves the JavaScript predicate. Remote search is exercised separately.
- **Uploads and playback.** The coordinator suite enumerates 108 combinations of destinations and archive acknowledgements. The upload model checks six invariants over 1,268 traces and replays deliberate faults. Generated playback event sequences check that stopping a listen prevents stale callbacks and retries from restarting it.

## Scope

The history contains 510 non-merge commits through the baseline. A subject search for fixes, regressions, and related terms identified 116 candidates. This is a discovery aid, not a count of distinct defects. Test names reference source commits where the behaviour can be reconstructed. Layout changes, platform compatibility, and historical fixes with ambiguous descriptions still require separate evidence. The arguments above apply only to the stated models.

The 100-file cold-storage fixture reduced object queries from 1,100 to 11 by sharing successful lookups within one non-deleting run. Media enumeration, transfers, and writes are separate. The existing first-100-objects-per-type lookup limit remains. Deleting runs still fetch fresh references. The [cache guide](cosmic-content-webhook.md) covers pricing and operational checks.

## Measurements on 20 December 2026

With Node 26.15.1 and Bun 1.5.0, two local production servers returned the following warm median response times in milliseconds. Requests alternated between builds. Each route had two warm-ups and eleven measured responses per build. This measures complete local HTML responses, excluding browser rendering and network latency to a visitor.

| Route | Baseline | Updated |
| --- | ---: | ---: |
| Homepage | 18.8 | 15.8 |
| Schedule | 7.1 | 5.9 |
| Shows | 9.6 | 8.9 |
| One episode detail | 17.0 | 7.0 |

The visible schedule matched byte-for-byte in screenshots at 390 px in New York and 1,440 px in London. Each showed the same 14 slots as its baseline. The local title-matching fixture fell from 26.6350 to 0.7249 ms per 5,000 titles. Parsing a nonexistent London spring clock time fell from 4.1154 to 0.0059 ms. These are individual operations and do not predict overall request speed.

Counting tracked TypeScript, JavaScript, MJS, JSX, TSX, and CSS files, the five application directories went from 47,964 to 38,201 lines. Including tests and scripts, the repository went from 62,968 to 54,372 lines. The application directories are `app`, `components`, `cosmic`, `hooks`, and `lib`.

## Second pass against `98d7038`

The local production replay uses an intercepted Cosmic transport. Only the initial fills and refreshes initiated by the app count as reads. No live content is edited.

| Consumer | Reproduction | Baseline and expected behaviour |
| --- | --- | --- |
| Station operator paying for repeat searches | Warm episode search for `test`, then repeat it after each of five unrelated changes to the homepage, posts, videos, navigation, and schedule. | Each change triggered another upstream search. All five should reuse the existing result. A genre edit must still fetch fresh data. |
| Listeners reopening the same archive pages during an edit | Warm two episode pages, edit a third episode, then reopen the first two. Edit just one of the first pair and repeat. | Both detail records were fetched each time. The unrelated edit should fetch neither, and the targeted edit should fetch one. These counts exclude shared related lists. |
| A listener following the current broadcast while its episode is published | With no matching Cosmic schedule slot, resolve a RadioCult event before its Cosmic record exists. Publish the matching record, invalidate its tags, then request the same event again on the same process. | The previous per-title cache kept returning no link for up to 15 minutes. The next metadata request should resolve the new link. The reverse should happen on deletion. |
| A listener opening the matching episode for a live show | Put a punctuation-only title ahead of a valid partial match in the published list. Resolve `Live` against `…` and `Jazz Live`. | The punctuation-only title normalised to an empty string and matched everything. The listener should receive the actual show link. |

For a detail cached under slug S with stable ID I, the entry carries both the slug tag and ID tag. An edit that retains I and changes S to T therefore intersects the old entry by I and a cached miss for T by T. An unrelated edit with a different ID and a different slug intersects neither detail tag. This assumes unique slugs per type, stable IDs, and complete event identities. Missing identity information deliberately triggers broader invalidation. Generated tests check those intersections, and the production replay checks the observed fetch counts.

## Fourth pass against `74e51b5`

A station operator pays for repeated catalogue lookups as listeners type host names or follow old presenter links. In the intercepted production build, visit ten host profiles, try six title searches, and open three missing slugs. The previous build made 19 host reads. Two shared directories cover the same requests. Edit an episode, revisit the ten hosts, and repeat one search. The previous build made 11 more host reads. The new build made none. Renaming a presenter still refreshed both directories and resolved the previously missing slug. These are outbound calls in one process, independent of vendor billing.

For recommendations, assume each source has distinct IDs in descending broadcast order, and the same episode has the same date in both lists. A row beyond position n already has n distinct predecessors in its own list. Stable sorting the union with genre results first and retaining the first occurrence of each ID cannot move those predecessors behind it. Consequently, taking n rows per source suffices for the top n. Generated tests compare overlapping, tied, and sparse lists with a full merge.
