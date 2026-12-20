import type { ShowCardSource } from './show-card-data';
import { resolveEpisodeImage } from './episode-image';
import {
  CosmicImage,
  PostObject,
  VideoObject,
  GenreObject,
  LocationObject,
  HostObject,
  TakeoverObject,
  ShowTypeObject,
} from './cosmic-config';

export interface CosmicObjectMeta {
  external_image_url?: string;
  date?: string;
  broadcast_date_old?: string;
  [key: string]: unknown;
  subtitle: null;
  featured_on_homepage: boolean;
  image: Image;
  tags: { name: string; slug?: string }[];
  genres: Genre[];
  locations: Location[];
  regular_hosts: RegularHost[];
  takeovers: TakeoverObject[];
  description: null;
  page_link: null;
  source: null;
  broadcast_date: string;
  broadcast_time: string;
  duration: string;
  player: string | null;
  tracklist: string | null;
  body_text: null;
  radiocult_media_id: null;
}

interface Genre {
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
  metadata: null;
}

interface Image {
  url: string;
  imgix_url: string;
}

interface Location {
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
    description: null;
    image: null;
  };
}

interface RegularHost {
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
    description: string | null;
    image: Image;
  };
}

export interface CosmicItem {
  id: string;
  slug: string;
  title: string;
  type: string; // e.g., "episodes", "posts"
  metadata: CosmicObjectMeta;
}

export interface HomepageHeroItem extends CosmicItem {}

export interface HomepageSection {
  is_active: boolean;
  title: string;
  type: string; // e.g., "Shows", "Editorial", "Custom", "regular-hosts", "new-voices", "friday-curates"
  layout: 'Grid' | 'Unique';
  itemsPerRow?: number;
  items: string[];
  color?: string;
  subtitle?: string;
  description?: string;
}

export interface ColouredSection {
  title: string;
  time: string;
  description: string;
  show_type: string[]; // Array of show type IDs
}

export interface HomepageSectionItem extends CosmicItem {}

export interface ProcessedHomepageSection extends Omit<HomepageSection, 'items' | 'layout'> {
  time?: string;
  items: ShowCardSource[];
  layout: 'Grid' | 'Unique';
}

export interface PageOrderItem {
  id: string;
  slug: string;
  title: string;
  type:
    | 'latest-episodes'
    | 'sections'
    | 'coloured-sections'
    | 'membership-promo'
    | 'genre-selector'
    | 'location-selector'
    | 'archive-block'
    | 'video-block'
    | 'editorial-block'
    | string;
  metadata: Record<string, unknown> & {
    title?: string;
    description?: string;
    button_text?: string;
    number_of_latest_shows?: number;
    type?: string;
    items?: CosmicItem[] | VideoObject[] | PostObject[];
    coloured_sections?: ColouredSection[];
    coloured_section?: {
      title: string;
      time?: string;
      description?: string;
      colour?: string;
      episodes?: (string | CosmicItem)[];
      hosts?: (string | { id: string })[];
      show_type?: string | { id: string; metadata?: { colour?: { value?: string } } };
    }[];
  };
}

export interface LatestEpisodesConfig {
  number_of_latest_shows: number;
}

export interface MembershipPromoConfig {
  title: string;
  description: string;
  button_text?: string;
}

export interface Announcement {
  id: string;
  title: string;
  metadata: {
    image?: { url: string };
    body?: string;
    button_text?: string;
    button_url?: string;
    start_date?: string;
    end_date?: string;
  };
}

export interface CosmicHomepageData {
  slug: 'homepage';
  title: 'Homepage';
  type: 'homepage';
  metadata: {
    seo?: PostType['metadata']['seo'];
    display_announcement?: boolean;
    announcement?: Announcement | string;
    display_hero_items?: boolean;
    heroLayout: 'Split' | 'FullWidth' | 'Full Width' | 'Carousel' | string;
    heroItems: HomepageHeroItem[];
    page_order: PageOrderItem[];
    sections?: HomepageSection[]; // Keep for backwards compatibility
    coloured_sections?: ColouredSection[];
    // Hand-picked episodes for the "From the Archive" section. When empty,
    // the homepage auto-selects random archive episodes.
    archive_shows?: CosmicItem[];
  };
}

export interface CosmicAPIObject<T> {
  object: T;
}

export type EventType = {
  id: string;
  slug: string;
  title: string;
  type: 'events';
  created_at: string;
  modified_at?: string;
  metadata: {
    image: {
      url: string;
      imgix_url: string;
    } | null;
    external_image_url?: string | null;
    event_date: string;
    location: string;
    description: string;
    ticket_link: string;
    featured_on_homepage: boolean;
  };
};

export type PostType = {
  slug: string;
  title: string;
  type: 'posts';
  metadata: {
    seo: {
      title: string;
      description: string;
      og_title: string;
      og_description: string;
      og_image: {
        url: string;
        imgix_url: string;
      };
    };
    // Labelled Compact/Wide in Cosmic; use getPostKind() to tell video posts apart.
    type: {
      key: 'article' | 'video';
      value: string;
    };
    categories: { id: string; title: string; slug: string }[];
    image: {
      url: string;
      imgix_url: string;
    };
    image_gallery: {
      image: {
        url: string;
        imgix_url: string;
      };
    }[];
    author: null | { id: string; title: string; slug: string };
    date: string;
    excerpt: string;
    content: string;
    is_featured: boolean;
    featured_size: {
      key: 'large' | 'medium' | 'small';
      value: 'Large' | 'Medium' | 'Small';
    };
    image_aspect_ratio: {
      key: '16_9' | '4_3' | '1_1';
      value: 'Video' | 'Photo' | 'Square';
    };
  };
};

export type VideoType = {
  slug: string;
  title: string;
  type: 'videos';
  metadata: {
    categories: {
      id: string;
      slug: string;
      title: string;
      content: string;
      bucket: string;
      created_at: string;
      modified_at: string;
      status: string;
      published_at: string;
      modified_by: string;
      created_by: string;
      type: 'video-categories';
      metadata: null;
    }[];
    image: null | string;
    video_url: string;
    direct_video: null | string;
    description: null | string;
    featured_on_homepage: boolean;
  };
};

export type TakeoverType = {
  slug: string;
  title: string;
  type: 'takeovers';
  metadata: {
    description: string;
    image: {
      url: string;
      imgix_url: string;
    };
  };
};

export type GenreType = {
  slug: string;
  title: string;
  type: 'genres';
};

export type LocationType = {
  slug: string;
  title: string;
  type: 'locations';
};

export type RegularHostType = {
  slug: string;
  title: string;
  type: 'regular-hosts';
  metadata: {
    description: string;
    image: {
      url: string;
      imgix_url: string;
    };
  };
};

export interface AboutObject {
  id: string;
  slug: string;
  title: string;
  type: 'about';
  metadata: {
    hero_image: CosmicImage;
    hero_title: string;
    hero_subtitle: string;
    mission_title: string;
    mission_content: string;
    story_title: string;
    story_image: CosmicImage;
    timeline: {
      year: string;
      title: string;
      content: string;
    }[];
    connect_title: string;
    connect_content: string;
    social_links: {
      instagram?: string;
      twitter?: string;
      facebook?: string;
    };
    contact_info: {
      email: string;
      phone: string;
      location: string;
    };
  };
}

export interface EpisodeObject {
  id: string;
  slug: string;
  key?: string;
  url?: string;
  title: string;
  type: 'episode';
  metadata: {
    subtitle?: string | null;
    radiocult_event_id: string | null;
    radiocult_show_id: string | null;
    radiocult_artist_id: string | null;
    radiocult_synced: boolean;
    radiocult_synced_at: string | null;
    /**
     * Broadcast date in YYYY-MM-DD format (stored as Cosmic date field)
     * Previously stored as full ISO string like "2025-09-04T07:00:00+00:00"
     * Now stores date-only like "2025-09-04"
     */
    broadcast_date: string | null;
    /**
     * Legacy field - old ISO string format during migration
     * Example: "2025-09-04T07:00:00+00:00"
     * Used as fallback until migration completes
     */
    broadcast_date_old?: string | null;
    /**
     * Broadcast time in HH:MM format (24-hour, Europe/London local wall time)
     * Example: "13:30" for 1:30 PM UK
     */
    broadcast_time: string | null;
    broadcast_day?: string | null;
    duration: string | null;
    description: string | null;
    image: CosmicImage | null;
    /**
     * External image URL for cold storage (Vercel Blob).
     * Used for episodes beyond position 1000 to reduce Cosmic storage costs.
     * Frontend should check this field first, then fall back to image.
     */
    external_image_url?: string | null;
    player: string | null;
    tracklist: string | null;
    body_text: string | null;
    mixcloud_submission_notes?: string | null;
    genres: GenreObject[];
    locations: LocationObject[];
    regular_hosts: HostObject[];
    takeovers: TakeoverObject[];
    type: ShowTypeObject;
    featured_on_homepage: boolean;
    source: string | null;
    page_link?: string | null;
  };
  created_at: string;
  modified_at: string;
  published_at: string;
  status: string;
}

/**
 * Get the display image URL for an episode: its own image (cold storage first),
 * then its host's, then the placeholder.
 */
export function getEpisodeImageUrl(episode: EpisodeObject | null | undefined): string {
  return resolveEpisodeImage(episode?.metadata) || '/image-placeholder.png';
}
