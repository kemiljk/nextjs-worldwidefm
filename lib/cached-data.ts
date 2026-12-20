import type { AboutPage, MembershipPage } from './cosmic-service';

import { getPublicObject, getPublicObjects } from './cosmic-public';

export async function getCachedGenres() {
  const response = await getPublicObjects(
    { type: 'genres' },
    { props: 'id,slug,title', depth: 0, limit: 1000 }
  );
  return response.objects as { id: string; slug: string; title: string }[];
}

export async function getCachedHostBySlug(slug: string) {
  return (
    await getPublicObject(
      { type: 'regular-hosts', slug },
      { props: 'id,slug,title,type,content,metadata', depth: 2 }
    )
  ).object;
}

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
