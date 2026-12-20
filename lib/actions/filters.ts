'use server';

import { getPublicFacet } from '../public-facets';

export async function getShowsFilters() {
  const [genres, hosts, takeovers, locations] = await Promise.all([
    getPublicFacet('genres'),
    getPublicFacet('regular-hosts'),
    getPublicFacet('takeovers'),
    getPublicFacet('locations'),
  ]);
  return { genres, hosts, takeovers, locations, featuredShows: [], series: [] };
}

export async function fetchGenres() {
  try {
    return { success: true, genres: await getPublicFacet('genres') };
  } catch (error) {
    console.error('Error fetching genres:', error);
    return { success: false, genres: [] };
  }
}
