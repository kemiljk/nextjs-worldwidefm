import { getPublicObjects } from './cosmic-public';
import type { EpisodeObject } from './cosmic-types';

// Group relationship lookups by key rather than issuing an HTTP request per slot.
// Sort before splitting so permutations share all cache keys, including page boundaries.
export async function episodeIndex(field: 'id' | 'slug', values: string[], depth: number) {
  const keys = [...new Set(values.filter(Boolean))].sort();
  const index = new Map<string, EpisodeObject>();
  for (let start = 0; start < keys.length; start += 100) {
    const batch = keys.slice(start, start + 100);
    const { objects } = await getPublicObjects(
      { type: 'episode', [field]: { $in: batch } },
      { props: 'id,slug,title,type,created_at,modified_at,metadata', depth, limit: batch.length }
    );
    for (const item of objects) index.set(item[field], item);
  }
  return index;
}
