// Card links use names and slugs, plus host artwork when a show has none.
// Keep full relationship objects on JSON endpoints which expose them to consumers.
const relation = (key: string) =>
  ['id', 'slug', 'title', 'name'].map(field => `metadata.${key}.${field}`).join(',');

const hostArt =
  'metadata.regular_hosts.metadata.image,metadata.regular_hosts.metadata.external_image_url';
const base =
  'id,slug,title,type,metadata.broadcast_date,metadata.image,metadata.external_image_url';
const playback =
  'created_at,metadata.broadcast_time,metadata.description,metadata.subtitle,metadata.player,metadata.duration,metadata.featured_on_homepage';

export const RELATED_EPISODE_PROPS = [
  base,
  relation('genres'),
  relation('regular_hosts'),
  hostArt,
].join(',');
export const CARD_PROPS = [
  RELATED_EPISODE_PROPS,
  playback,
  relation('locations'),
  relation('takeovers'),
].join(',');
export const API_PROPS = [
  base,
  playback,
  'metadata.genres,metadata.regular_hosts,metadata.locations,metadata.takeovers',
].join(',');
export const DETAIL_PROPS = [
  CARD_PROPS,
  'status,metadata.broadcast_date_old,metadata.body_text,metadata.tracklist,metadata.regular_hosts.metadata.instagram',
].join(',');
export const SCHEDULE_PROPS = [
  base,
  hostArt,
  'created_at,modified_at,metadata.broadcast_time,metadata.duration,metadata.genres.title,metadata.regular_hosts.title',
].join(',');
export const EPISODE_LINKS = ['genres', 'hosts', 'locations', 'takeovers'] as const;
