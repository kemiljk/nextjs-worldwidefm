import 'server-only';
import type { RadioShowObject } from './cosmic-config';
import { extractDatePart } from './date-utils';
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

export async function getRadioShows(
  params: {
    limit?: number;
    skip?: number;
    sort?: string;
    status?: string;
    exclude_ids?: string[];
    /** Narrower props/depth for card lists; defaults return full episodes. */
    props?: string;
    depth?: number;
    filters?: {
      genre?: string;
      host?: string;
      takeover?: string;
      isNew?: boolean;
      /** Published episodes broadcasting after today, e.g. a series announced ahead of time. */
      upcoming?: boolean;
    };
  } = {}
): Promise<{ objects: RadioShowObject[]; total: number }> {
  try {
    let query: Record<string, unknown> = {
      type: 'episode',
      status: params.status || 'published',
    };

    if (params.exclude_ids && params.exclude_ids.length > 0) {
      query = {
        ...query,
        id: {
          $nin: params.exclude_ids,
        },
      };
    }

    const today = new Date();
    const todayStr = extractDatePart(today.toISOString());

    if (params.filters) {
      const { genre, host, takeover, isNew, upcoming } = params.filters;

      if (upcoming) {
        query = {
          ...query,
          'metadata.broadcast_date': { $gt: todayStr },
        };
      } else if (isNew) {
        const thirtyDaysAgo = new Date();
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
        query = {
          ...query,
          'metadata.broadcast_date': {
            $gte: extractDatePart(thirtyDaysAgo.toISOString()),
            $lte: todayStr,
          },
        };
      } else {
        query = {
          ...query,
          'metadata.broadcast_date': { $lte: todayStr },
        };
      }

      if (genre) {
        query = {
          ...query,
          'metadata.genres.id': genre,
        };
      }

      if (host) {
        const hosts = Array.isArray(host) ? host : [host];
        query = {
          ...query,
          'metadata.regular_hosts.id': { $in: hosts },
        };
      }

      if (takeover) {
        query = {
          ...query,
          'metadata.takeovers.id': takeover,
        };
      }
    } else {
      query = {
        ...query,
        'metadata.broadcast_date': { $lte: todayStr },
      };
    }

    const response = await getPublicObjects(query, {
      props: params.props || 'id,slug,title,metadata,type',
      limit: params.limit || 10,
      skip: params.skip || 0,
      sort: params.sort || '-metadata.broadcast_date',
      depth: params.depth ?? 2,
    });
    return {
      objects: response.objects || [],
      total: response.total || 0,
    };
  } catch (error) {
    if (error instanceof Error) {
      console.error('Error details:', {
        message: error.message,
        stack: error.stack,
        name: error.name,
      });
    }
    throw error;
  }
}

export { transformShowToViewData } from './transform-show-to-view-data';
