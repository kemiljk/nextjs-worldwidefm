import { toShowCardData } from '@/lib/show-card-data';
import { getEpisodesForShows } from '@/lib/episode-service';
import { ShowCard } from './ui/show-card';

interface LatestEpisodesProps {
  config?: {
    number_of_latest_shows?: number;
  };
  hasHeroItems?: boolean;
}

export default async function LatestEpisodes({
  config,
  hasHeroItems = false,
}: LatestEpisodesProps) {
  const baseLimit = config?.number_of_latest_shows || 5;
  const limit = hasHeroItems ? 20 : baseLimit;
  const offset = hasHeroItems ? 0 : 2;

  // The homepage already reads the first 20 playable shows for its hero.
  const reuseFirstPage = offset + limit <= 20;
  const response = await getEpisodesForShows({
    limit: reuseFirstPage ? 20 : limit,
    offset: reuseFirstPage ? 0 : offset,
    listenBackOnly: true,
  });
  const episodes = reuseFirstPage ? response.shows.slice(offset, offset + limit) : response.shows;

  if (episodes.length === 0) {
    return null;
  }

  return (
    <section className='py-8 px-5'>
      <h2 className='text-h8 md:text-h7 font-bold mb-4 tracking-tight'>LATEST SHOWS</h2>
      <div className='grid grid-cols-2 md:grid-cols-5 gap-3 w-full h-auto '>
        {episodes.map(episode => (
          <ShowCard
            key={episode.key || episode.id || episode.slug}
            show={{
              ...toShowCardData(episode),
              url: episode.metadata?.player
                ? episode.metadata.player.startsWith('http')
                  ? episode.metadata.player
                  : `https://www.mixcloud.com${episode.metadata.player}`
                : episode.url || '',
              key: episode.slug,
            }}
            slug={`/episode/${episode.slug}`}
            playable
          />
        ))}
      </div>
    </section>
  );
}
