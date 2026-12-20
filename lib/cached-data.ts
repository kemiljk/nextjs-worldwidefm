import { cache } from 'react';
import { hostDirectory } from './host-directory';
import type { AboutPage, MembershipPage } from './cosmic-service';

import { getPublicObject, getPublicObjects } from './cosmic-public';

export async function getCachedGenres() {
  const response = await getPublicObjects(
    { type: 'genres' },
    { props: 'id,slug,title', depth: 0, limit: 1000 }
  );
  return response.objects as { id: string; slug: string; title: string }[];
}

const profileFields =
  'id,slug,title,type,content,metadata.description,metadata.image,metadata.external_image_url,metadata.instagram,metadata.genres.id,metadata.genres.title,metadata.genres.slug,metadata.genres.name,metadata.locations.id,metadata.locations.title,metadata.locations.slug,metadata.location';

// Metadata and page rendering share one lookup within the same React request.
export const getCachedHostBySlug = cache(async (slug: string) => {
  const hosts = await hostDirectory(profileFields, ['genres', 'locations']);
  if (hosts) return hosts.find((host: { slug: string }) => host.slug === slug) ?? null;
  return (
    await getPublicObject(
      { type: 'regular-hosts', slug },
      { props: 'id,slug,title,type,content,metadata', depth: 2 }
    )
  ).object;
});

export async function getCachedTakeoverBySlug(slug: string) {
  return (
    await getPublicObject(
      { type: 'takeovers', slug },
      { props: 'id,slug,title,type,content,metadata', depth: 2 }
    )
  ).object;
}

export async function getCachedNavigation() {
  return getPublicObject(
    { type: 'navigation', slug: 'navigation' },
    { props: 'id,slug,title,metadata', depth: 1 }
  );
}

export async function getCachedAboutPage(): Promise<AboutPage | null> {
  return (await getPublicObject({ type: 'about', slug: 'about' }, { props: 'metadata', depth: 2 }))
    .object;
}

export async function getCachedMembershipPage(): Promise<MembershipPage | null> {
  return (
    await getPublicObject(
      { type: 'memberships', slug: 'membership' },
      { props: 'slug,title,content,metadata,type', depth: 1 }
    )
  ).object;
}
