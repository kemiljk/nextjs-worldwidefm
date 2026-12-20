import 'server-only';
import type { RadioShowObject } from './cosmic-config';
import { API_PROPS, CARD_PROPS, EPISODE_LINKS } from './episode-fields';
import { getPublicObjects } from './cosmic-public';

export interface TimelineItem {
  year: string;
  title: string;
  content: string;
}

export interface AboutMetadata {
  hero_title: string;
  hero_subtitle: string;
  mission_content: string;
  connect_title: string;
  connect_content: string;
  social_links: {
    id: string;
    slug: string;
    title: string;
    content: string;
    bucket: string;
    created_at: string;
    modified_at: string;
    status: string;
    published_at: string;
    type: string;
    metadata: {
      instagram: string;
      twitter: string;
      facebook: string;
    };
  };
  contact_info: {
    id: string;
    slug: string;
    title: string;
    content: string;
    bucket: string;
    created_at: string;
    modified_at: string;
    status: string;
    published_at: string;
    type: string;
    metadata: {
      email: string;
      phone: string;
      location: string;
    };
  };
  partner_with_us_title: string;
  partner_with_us_description: string;
  partner_with_us: PartnerWithUs[];
}

export interface PartnerWithUs {
  logo: {
    url: string;
    imgix_url: string;
  };
  name: string;
}

export interface AboutPage {
  slug: string;
  title: string;
  type: string;
  metadata: AboutMetadata;
}

export interface MembershipPage {
  slug: string;
  title: string;
  content: string;
  type: string;
  metadata: unknown;
}

export function getHostArchive(
  hostId: string,
  limit: number,
  offset = 0,
  projection: 'card' | 'api' = 'card'
) {
  return getPublicObjects(
    {
      type: 'episode',
      'metadata.regular_hosts.id': { $in: [hostId] },
      'metadata.broadcast_date': { $lte: new Date().toISOString().slice(0, 10) },
    },
    {
      props: projection === 'api' ? API_PROPS : CARD_PROPS,
      relationshipTags: EPISODE_LINKS,
      depth: 1,
      limit,
      skip: offset,
      sort: '-metadata.broadcast_date',
    }
  );
}

const upcomingWindow = 100;

// Most hosts have no future broadcast. Share one ordered query across host
// pages, but never infer absence from a truncated or unresolved result.
export async function getUpcomingHostShows(
  hostId: string,
  limit: number
): Promise<RadioShowObject[]> {
  const query = {
    type: 'episode',
    'metadata.broadcast_date': { $gt: new Date().toISOString().slice(0, 10) },
  };
  const options = {
    props: CARD_PROPS,
    relationshipTags: EPISODE_LINKS,
    depth: 1,
    sort: 'metadata.broadcast_date',
  };
  const { objects, total } = await getPublicObjects(query, { ...options, limit: upcomingWindow });
  const shows: RadioShowObject[] = objects;
  if (
    shows.length < upcomingWindow &&
    shows.length === total &&
    shows.every(show => {
      const hosts = show.metadata?.regular_hosts;
      return hosts == null || (Array.isArray(hosts) && hosts.every(host => !!host?.id));
    })
  ) {
    return shows
      .filter(show => show.metadata?.regular_hosts?.some(host => host.id === hostId))
      .slice(0, limit);
  }
  return (
    await getPublicObjects(
      { ...query, 'metadata.regular_hosts.id': { $in: [hostId] } },
      { ...options, limit }
    )
  ).objects;
}

export { transformShowToViewData } from './transform-show-to-view-data';
