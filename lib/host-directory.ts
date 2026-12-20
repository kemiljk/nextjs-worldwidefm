import { getPublicObjects } from './cosmic-public';
import type { ContentLinkTag } from './content-cache-policy';

// Keep profiles separate from search summaries. Search never loads biographies
// or artwork, and its response has exactly Cosmic's existing field projection.
export async function hostDirectory(props: string, links: readonly ContentLinkTag[]) {
  const limit = 1000;
  const { objects, total } = await getPublicObjects(
    { type: 'regular-hosts' },
    { props, depth: 1, sort: '-created_at', limit, relationshipTags: links }
  );
  // A partial directory cannot establish absence or a filtered page boundary.
  if (objects.length >= limit || objects.length !== total) return null;
  return objects;
}
