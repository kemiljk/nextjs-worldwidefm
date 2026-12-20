import { broadcastToISOString } from './date-utils';
import { resolveEpisodeImage } from './episode-image';

export interface CardRelation {
  id?: string;
  slug?: string;
  title?: string;
  name?: string;
}
interface CardDetails {
  date?: string;
  broadcast_date?: string | null;
  broadcast_time?: string | null;
  broadcast_date_old?: string | null;
  duration?: string | number | null;
  player?: string | null;
  location?: CardRelation;
  locations?: CardRelation[];
  genres?: CardRelation[];
  regular_hosts?: CardRelation[];
}
export interface ShowCardSource extends CardDetails {
  id?: string;
  slug: string;
  key?: string;
  type?: string;
  title?: string;
  name?: string;
  url?: string | null;
  image?: string;
  imgix_url?: string;
  created_at?: string;
  created_time?: string;
  host?: string;
  user?: { name?: string; username?: string };
  pictures?: { large?: string; medium?: string; small?: string };
  enhanced_genres?: CardRelation[];
  tags?: (string | (CardRelation & { key?: string }))[];
  __source?: string;
  episodeData?: unknown;
  metadata?: CardDetails & {
    subtitle?: string | null;
    description?: string | null;
    video_url?: string | null;
    image?: { imgix_url?: string; url?: string } | null;
    external_image_url?: string | null;
  };
}
const relations = (items: CardRelation[] = []) =>
  items.map(({ id, slug, title, name }) => ({ id, slug, title: title || name }));

/** Public card/player data only. Detail pages keep their full body and tracklist separately. */
export function toShowCardData<T extends ShowCardSource>(show: T) {
  const source = show.metadata || {};
  const image = resolveEpisodeImage(source) || show.image || '/image-placeholder.png';
  const player = source.player || show.player || show.url || '';
  const genres = relations(source.genres || show.genres || []);
  const hosts = relations(source.regular_hosts || show.regular_hosts || []);
  const locations = relations(source.locations || show.locations || []);
  const metadata = {
    external_image_url: image,
    image: { imgix_url: image, url: image },
    broadcast_date: source.broadcast_date || show.broadcast_date,
    broadcast_time: source.broadcast_time || show.broadcast_time,
    broadcast_date_old: source.broadcast_date_old,
    date: source.date,
    duration: source.duration || show.duration,
    player,
    genres,
    regular_hosts: hosts,
    locations,
    location: source.location
      ? { title: source.location.title || source.location.name }
      : undefined,
  };
  return {
    id: show.id,
    slug: show.slug,
    type: show.type,
    key: show.slug || show.key,
    title: show.title || show.name,
    name: show.title || show.name,
    url: player && !player.startsWith('http') ? `https://www.mixcloud.com${player}` : player,
    image,
    pictures: { large: image, medium: image },
    broadcast_date: metadata.broadcast_date,
    broadcast_time: metadata.broadcast_time,
    created_time:
      show.created_time ||
      broadcastToISOString(
        metadata.broadcast_date,
        metadata.broadcast_time,
        metadata.broadcast_date_old
      ) ||
      show.created_at,
    created_at: show.created_at,
    genres,
    regular_hosts: hosts,
    hosts,
    locations,
    host: show.host || hosts[0]?.title || '',
    user: { name: show.user?.name || show.host || hosts[0]?.title || '' },
    metadata,
  };
}
