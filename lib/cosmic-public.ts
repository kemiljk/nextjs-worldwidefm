import 'server-only';
import { cacheLife, cacheTag } from 'next/cache';
import { createHash } from 'node:crypto';
import { getCosmicReadKey } from './cosmic-server-env';
import {
  contentLifetime,
  contentTags,
  episodeReadTags,
  type ContentLinkTag,
  isArchivedEpisode,
  isDailyEpisodeList,
  isAccountType,
} from './content-cache-policy';

export interface PublicReadOptions {
  /** Complete dependencies for an explicit, shallow projection only. */
  relationshipTags?: readonly ContentLinkTag[];
  /** Ranked related cards omit audio and roll over with their UTC date key. */
  relatedCards?: boolean;
  props?: string;
  depth?: number;
  limit?: number;
  skip?: number;
  after?: string;
  sort?: string;
}

function stableValue(value: unknown, operator?: string): unknown {
  if (Array.isArray(value)) {
    // Only these string membership operators are sets. Sort precedence,
    // ordinary arrays and mixed values must retain their original order.
    if (
      (operator === '$in' || operator === '$nin') &&
      value.every(item => typeof item === 'string')
    )
      return [...new Set(value)].sort();
    return value.map(item => stableValue(item));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, stableValue(item, key)])
    );
  }
  return value;
}

export class CosmicReadError extends Error {
  constructor(
    public status: number,
    operation: string
  ) {
    super(`Cosmic ${operation} failed (${status})`);
  }
}

async function fetchObjects(bucket: string, queryJson: string, optionsJson: string) {
  const readKey = getCosmicReadKey();
  if (!bucket || !readKey) throw new Error('Cosmic public read configuration is missing');
  const query = JSON.parse(queryJson);
  const { relationshipTags: _links, relatedCards: _related, ...options } = JSON.parse(optionsJson);

  const url = new URL(`https://api.cosmicjs.com/v3/buckets/${encodeURIComponent(bucket)}/objects`);
  url.searchParams.set('read_key', readKey);
  url.searchParams.set('status', 'published');
  // Opt into Cosmic's CDN on a miss. Next's no-store below avoids a third
  // application cache whose entries would outlive our webhook tags.
  url.searchParams.set('use_cache', 'true');
  url.searchParams.set('query', queryJson);
  for (const [key, value] of Object.entries(options)) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  const operation = typeof query.type === 'string' ? query.type : 'object';
  const fingerprint = createHash('sha256')
    .update(queryJson + JSON.stringify(options))
    .digest('hex')
    .slice(0, 12);
  // This function runs only on cache fills. Never log the URL, keys or content.
  for (let attempt = 0; attempt < 2; attempt++) {
    const start = performance.now();
    let status = 0;
    let bytes = 0;
    let cdn = 'unknown';
    try {
      const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
      status = response.status;
      const cache = response.headers.get('x-cache') || '';
      if (/\bHIT\b/i.test(cache)) cdn = 'hit';
      else if (/\bMISS\b/i.test(cache)) cdn = 'miss';
      const text = await response.text();
      bytes = Buffer.byteLength(text);
      if (status === 404) {
        // Only Cosmic's documented empty result is an absence, not a bad bucket/route.
        let body;
        try {
          body = JSON.parse(text);
        } catch {
          throw new CosmicReadError(status, operation);
        }
        if (/no objects found/i.test(String(body.message || body.error || ''))) {
          return { objects: [], total: 0 };
        }
      }
      if (!response.ok) throw new CosmicReadError(status, operation);
      const body = JSON.parse(text);
      if (!Array.isArray(body.objects)) throw new CosmicReadError(502, operation);
      if (body.objects.some((object: { type?: string }) => isAccountType(object.type || ''))) {
        throw new Error('Account reads cannot use the public cache');
      }
      return { objects: body.objects, total: body.total ?? body.objects.length };
    } catch (error) {
      const retryable = status === 429 || status >= 500 || status === 0;
      if (attempt || !retryable) throw error;
      await new Promise(resolve => setTimeout(resolve, 250 + Math.random() * 250));
    } finally {
      console.info(
        JSON.stringify({
          event: 'cosmic.read',
          operation,
          fingerprint,
          cdn,
          status,
          bytes,
          durationMs: Math.round(performance.now() - start),
          attempt: attempt + 1,
        })
      );
    }
  }
  throw new CosmicReadError(503, operation);
}

// Collapse overlapping cold fills within one server process. Next owns all
// settled results and tag expiry. Failed requests leave no local entry.
const pending = new Map<string, ReturnType<typeof fetchObjects>>();
async function fill(bucket: string, queryJson: string, optionsJson: string) {
  const key = JSON.stringify([bucket, queryJson, optionsJson]);
  const existing = pending.get(key);
  if (existing) return existing;
  const request = fetchObjects(bucket, queryJson, optionsJson);
  pending.set(key, request);
  try {
    return await request;
  } finally {
    pending.delete(key);
  }
}

type PublishedResult = Awaited<ReturnType<typeof fetchObjects>>;

function tagRead(queryJson: string, optionsJson: string, result: PublishedResult) {
  const query = JSON.parse(queryJson);
  const type = query.type || 'object';
  const slug = typeof query.slug === 'string' ? query.slug : undefined;
  const { depth, relationshipTags, relatedCards } = JSON.parse(optionsJson) as PublicReadOptions;
  const item = result.objects[0];
  const hasId = typeof item?.id === 'string' && item.id.length > 0 && item.id.length <= 100;
  if (type === 'episode' && (depth === 0 || (depth === 1 && relationshipTags))) {
    // Without an ID a rename cannot be tracked. Keep such responses on the
    // list tags so that every episode change evicts them.
    const detail = slug && (!item || hasId) ? slug : undefined;
    cacheTag(...episodeReadTags(relationshipTags ?? [], detail, item?.id));
    const now = Date.now();
    const daily = detail
      ? isArchivedEpisode(item?.metadata, now)
      : !slug &&
        isDailyEpisodeList(query['metadata.broadcast_date'], result.objects, !!relatedCards, now);
    return contentLifetime(type, daily);
  }
  cacheTag(...contentTags(type, slug));
  if (depth === 1 && relationshipTags) cacheTag(...relationshipTags);
  else if ((depth ?? 1) > 0) cacheTag('content-relationships');
  return contentLifetime(type);
}

async function readCached(bucket: string, queryJson: string, optionsJson: string) {
  'use cache: remote';
  const result = await fill(bucket, queryJson, optionsJson);
  cacheLife(tagRead(queryJson, optionsJson, result));
  return result;
}

// Hot requests can hit the instance's bounded Next cache before a metered
// remote lookup. Apply the same tags to both tiers, including negative hits.
async function readLocal(bucket: string, queryJson: string, optionsJson: string) {
  'use cache';
  const result = await readCached(bucket, queryJson, optionsJson);
  const policy = tagRead(queryJson, optionsJson, result);
  // Check the shared tier less often for daily content. Webhooks expire both.
  const daily = policy.revalidate >= 86400;
  cacheLife({ stale: 30, revalidate: daily ? 300 : 60, expire: 600 });
  return result;
}

export async function getPublicObjects(
  query: Record<string, unknown>,
  options: PublicReadOptions = {}
) {
  const { status, ...publicQuery } = query;
  if (status && status !== 'published')
    throw new Error('Preview reads cannot use the public cache');
  if (isAccountType(String(query.type))) {
    throw new Error('Account reads cannot use the public cache');
  }
  const bucket = process.env.NEXT_PUBLIC_COSMIC_BUCKET_SLUG;
  if (!bucket) throw new Error('Cosmic public read configuration is missing');
  const canonical = { ...options };
  if (!canonical.skip) delete canonical.skip;
  if (canonical.props)
    canonical.props = [
      ...new Set([
        ...canonical.props
          .split(',')
          .map(p => p.trim())
          .filter(Boolean),
        'type',
      ]),
    ]
      .sort()
      .join(',');
  return readLocal(
    bucket,
    JSON.stringify(stableValue(publicQuery)),
    JSON.stringify(stableValue(canonical))
  );
}

export async function getPublicObject(
  query: Record<string, unknown>,
  options: PublicReadOptions = {}
) {
  const result = await getPublicObjects(query, { ...options, limit: 1 });
  return { object: result.objects[0] || null };
}
