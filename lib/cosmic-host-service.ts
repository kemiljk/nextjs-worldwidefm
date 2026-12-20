import { getPublicObjects } from './cosmic-public';

export interface CosmicHost {
  id: string;
  slug: string;
  title: string;
  type: 'regular-hosts';
  metadata?: {
    description?: string | null;
    image?: { url: string; imgix_url: string } | null;
    mixcloud_username?: string | null;
  } | null;
}

export async function getCosmicHosts(): Promise<CosmicHost[]> {
  try {
    const response = await getPublicObjects(
      { type: 'regular-hosts' },
      { limit: 1000, props: 'id,slug,title,type,metadata', depth: 1 }
    );
    return response.objects.map((host: CosmicHost) => ({
      id: host.id,
      slug: host.slug,
      title: host.title,
      type: 'regular-hosts' as const,
      metadata: host.metadata || null,
    }));
  } catch (error) {
    console.error('Error fetching Cosmic hosts:', error);
    return [];
  }
}
