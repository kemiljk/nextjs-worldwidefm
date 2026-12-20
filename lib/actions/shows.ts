'use server';
import type { ShowCardSource } from '../show-card-data';

import { applySearchToQuery } from '../search-query';

export async function getTakeovers({
  limit = 20,
  offset = 0,
  genre,
  location,
  host,
  searchTerm,
}: {
  limit?: number;
  offset?: number;
  genre?: string[];
  location?: string[];
  host?: string[];
  letter?: string;
  searchTerm?: string;
} = {}): Promise<{ shows: ShowCardSource[]; hasNext: boolean }> {
  try {
    const { getTakeovers: getTakeoversFromService } = await import('../episode-service');
    const response = await getTakeoversFromService({
      limit,
      offset,
      genre,
      location,
      host,
      searchTerm,
    });

    return {
      shows: response.shows || [],
      hasNext: response.hasNext || false,
    };
  } catch (error) {
    console.error('Error in getTakeovers:', error);
    return { shows: [], hasNext: false };
  }
}

export async function getRegularHosts({
  limit = 20,
  offset = 0,
  genre,
  location,
  letter,
  searchTerm,
}: {
  limit?: number;
  offset?: number;
  genre?: string[];
  location?: string[];
  letter?: string;
  searchTerm?: string;
} = {}): Promise<{ shows: ShowCardSource[]; hasNext: boolean }> {
  try {
    const { getPublicObjects } = await import('../cosmic-public');
    const query: Record<string, unknown> = {
      type: 'regular-hosts',
      status: 'published',
    };

    if (genre && genre.length > 0) {
      query['metadata.genres'] = { $in: genre };
    }
    if (location && location.length > 0) {
      query['metadata.locations'] = { $in: location };
    }
    if (letter) {
      query.title = { $regex: `^${letter}`, $options: 'i' };
    } else {
      applySearchToQuery(query, searchTerm);
    }

    const response = await getPublicObjects(query, {
      props:
        'id,slug,title,type,content,metadata.image,metadata.external_image_url,metadata.description,metadata.genres,metadata.locations',
      limit: Math.min(100, Math.max(1, limit)),
      skip: Math.max(0, offset),
      depth: 1,
    });

    return {
      shows: response.objects || [],
      hasNext: (response.objects || []).length === limit,
    };
  } catch (error) {
    console.error('Error in getRegularHosts:', error);
    return { shows: [], hasNext: false };
  }
}
