'use server';

import { getEpisodesForShows } from '@/lib/episode-service';
import { toShowCardData as transformShowToViewData } from '@/lib/show-card-data';

export async function fetchShowsByGenre(genreId: string, limit: number = 10) {
  try {
    const response = await getEpisodesForShows({
      genre: [genreId],
      random: true,
      limit,
    });

    if (!response.shows || response.shows.length === 0) {
      return { shows: [], isEmpty: true };
    }

    const transformedShows = response.shows.map(show => {
      const transformed = transformShowToViewData(show);
      return {
        ...transformed,
        key: transformed.slug,
      };
    });

    return { shows: transformedShows, isEmpty: false };
  } catch (error) {
    // Handle 404s gracefully - genres with no episodes
    const is404 =
      error &&
      typeof error === 'object' &&
      (('status' in error && error.status === 404) ||
        ('message' in error &&
          typeof error.message === 'string' &&
          /404|No objects found/.test(error.message)));

    if (is404) {
      return { shows: [], isEmpty: true };
    }

    console.error('Error fetching shows by genre:', error);
    return { shows: [], isEmpty: false };
  }
}
