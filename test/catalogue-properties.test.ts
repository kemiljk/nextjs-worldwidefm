import { expect, mock, test } from 'bun:test';
import * as fc from 'fast-check';
import { buildSearchRegex, foldSearchText } from '@/lib/search-query';
import { resolveEpisodeImage } from '@/lib/episode-image';
import { toShowCardData } from '@/lib/show-card-data';
import { tracklistHtmlToText, tracklistTextToHtml } from '@/lib/tracklist-format';
import { selectHomepageGenreEpisodes } from '@/lib/homepage-genre-selection';
import { deduplicateFilters } from '@/lib/filter-types';

let catalogue: string[] = [];
mock.module('@/lib/cosmic-public', () => ({
  getPublicObjects: async (_query: unknown, { skip, limit }: { skip: number; limit: number }) => ({
    total: catalogue.length,
    objects: catalogue.slice(skip, skip + limit).map(id => ({ id })),
  }),
}));
const { buildSearchPageQuery, getSearchPage, searchPageSchema } = await import('@/lib/search-page');

const terms = ['Gilles', 'Peterson', 'Clémentine', 'São', 'Bhok', 'a.b', '東京', 'Łódź', 'R&B'];
const words = fc.uniqueArray(fc.constantFrom(...terms), { minLength: 1, maxLength: 6 });
test('bbdc357, 7a11c3f — every usable word is required, in any order, independent of composed accents', () => {
  fc.assert(
    fc.property(words, fc.constantFrom(' ', ', ', '/', '|', '+'), (tokens, separator) => {
      const query = buildSearchRegex(tokens.join(separator).normalize('NFD'))!;
      expect(query.$regex).not.toContain('\\u');
      const match = new RegExp(query.$regex, query.$options);
      const title = tokens.toReversed().join(' with ');
      expect(match.test(title)).toBe(true);
      expect(match.test(foldSearchText(title))).toBe(true);
      for (let i = 0; i < tokens.length; i++)
        expect(match.test(tokens.filter((_, j) => j !== i).join(' '))).toBe(false);
    }),
    { numRuns: 250 }
  );
  expect(new RegExp(buildSearchRegex('a.b')!.$regex, 'i').test('a-b')).toBe(false);
});

test('b3b4355, c5b7172 — filters commute, deduplicate and never drop the publication cutoff', () => {
  fc.assert(
    fc.property(
      fc.array(fc.constantFrom('jazz', 'dub', 'rap', 'soul'), { maxLength: 20 }),
      fc.constantFrom('', 'Gilles', 'Sam Bhok'),
      (genres, searchTerm) => {
        const build = (genre: string[]) =>
          buildSearchPageQuery(searchPageSchema.parse({ genre, searchTerm }), '2026-11-05');
        const query = build(genres);
        expect(query).toEqual(build(genres.toReversed()));
        expect(query).toMatchObject({
          type: 'episode',
          status: 'published',
          'metadata.broadcast_date': { $lte: '2026-11-05' },
        });
        expect(query['metadata.genres']).toEqual(
          genres.length ? { $in: [...new Set(genres)].sort() } : undefined
        );
        expect(Object.hasOwn(query, 'title')).toBe(!!searchTerm);
        expect(query).not.toHaveProperty('$and');
      }
    )
  );
});

test('430ddfc, 40ac500 — concatenating paginated results returns the whole ordered collection exactly once', async () => {
  await fc.assert(
    fc.asyncProperty(fc.nat(90), fc.integer({ min: 1, max: 20 }), async (total, limit) => {
      catalogue = Array.from({ length: total }, (_, i) => String(i));
      const seen: string[] = [];
      for (let page = 0; page <= total; page++) {
        const result = await getSearchPage(
          searchPageSchema.parse({ offset: seen.length, limit }),
          '2026-04-02'
        );
        seen.push(...result.results.map((item: { id: string }) => item.id));
        expect(result.nextCursor).toBe(result.results.at(-1)?.id ?? null);
        expect(result.hasNext).toBe(seen.length < total);
        if (!result.hasNext) break;
        expect(result.results.length).toBe(limit);
      }
      expect(seen).toEqual(catalogue);
    })
  );
});

test('79c12f1 — host tracklists survive editing, including literal markup and entities', () => {
  const line = fc
    .array(
      fc.constantFrom(
        'A & B',
        '<Live Edit>',
        ' &amp; ',
        '🎵',
        '<br />',
        '東京',
        '  ',
        '"',
        '&nbsp;'
      ),
      { maxLength: 8 }
    )
    .map(parts => parts.join(''));
  fc.assert(
    fc.property(fc.array(line), fc.constantFrom('\n', '\r\n', '\r'), (lines, separator) => {
      const html = tracklistTextToHtml(lines.join(separator));
      const plain = tracklistHtmlToText(html);
      expect(plain).toBe(
        lines
          .map(s => s.trim())
          .filter(Boolean)
          .join('\n')
      );
      expect(tracklistTextToHtml(plain)).toBe(html);
    })
  );
});

test('758440a — card projections preserve artwork priority without leaking private metadata', () => {
  for (let mask = 0; mask < 16; mask++) {
    const urls = ['external', 'imgix', 'url', 'host'].map((v, i) =>
      mask & (1 << i) ? 'https://example.org/' + v : undefined
    );
    const metadata = {
      external_image_url: urls[0],
      image: { imgix_url: urls[1], url: urls[2] },
      regular_hosts: [
        { title: 'Host', metadata: { external_image_url: urls[3], email: 'private' } },
      ],
      body_text: 'private',
      mixcloud_submission_notes: 'private',
    };
    expect(resolveEpisodeImage(metadata)).toBe(urls.find(Boolean) || '');
    const card = toShowCardData({ slug: 'show', metadata });
    expect(card.image).toBe(urls.find(Boolean) || '/image-placeholder.png');
    expect(JSON.stringify(card)).not.toContain('private');
  }
});

test('homepage genre choices match string and expanded relations and reuse only as a last resort', () => {
  const genres = ['jazz', 'rap', 'soul'].map(id => ({ id, title: id }));
  fc.assert(
    fc.property(fc.array(fc.integer({ min: 0, max: 7 }), { maxLength: 12 }), masks => {
      const episodes = masks.map((mask, i) => ({
        id: String(i),
        metadata: { genres: genres.filter((_, j) => mask & (1 << j)).map(g => (i % 2 ? g : g.id)) },
      }));
      const result = selectHomepageGenreEpisodes(genres, episodes);
      const used = new Set<number>();
      genres.forEach((g, j) => {
        const candidates = masks.flatMap((m, i) => (m & (1 << j) ? [i] : []));
        const chosen = candidates.find(i => !used.has(i)) ?? candidates[0];
        expect(result[g.title]).toBe(episodes[chosen]);
        if (chosen !== undefined) used.add(chosen);
      });
    })
  );
});

test('deduplicating filter results is idempotent and preserves the first display title', () => {
  fc.assert(
    fc.property(
      fc.array(
        fc.record({
          id: fc.constantFrom('1', '2', '3'),
          title: fc.constantFrom('Jazz', ' JAZZ', 'Rap', 'Dub'),
          slug: fc.constant('slug'),
        })
      ),
      items => {
        const result = deduplicateFilters(items);
        expect(deduplicateFilters(result)).toEqual(result);
        expect(new Set(result.map(i => i.id)).size).toBe(result.length);
        expect(new Set(result.map(i => i.title.trim().toLowerCase())).size).toBe(result.length);
        if (items.length) expect(result[0]).toBe(items[0]);
      }
    )
  );
});

test('permutations and repeats use the same Cosmic search key', () => {
  fc.assert(
    fc.property(words, terms => {
      const reversed = [...terms].reverse();
      expect(buildSearchRegex([...reversed, ...terms].join(' '))).toEqual(
        buildSearchRegex(terms.join(' '))
      );
    })
  );
});
