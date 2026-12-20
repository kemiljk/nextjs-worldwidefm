import { cosmic } from '@/lib/cosmic-config';

function nameToSlug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

function stringSimilarity(str1: string, str2: string): number {
  const longer = str1.length > str2.length ? str1 : str2;
  const shorter = str1.length > str2.length ? str2 : str1;

  if (longer.length === 0) return 1.0;

  const editDistance = levenshteinDistance(longer, shorter);
  return (longer.length - editDistance) / longer.length;
}

function levenshteinDistance(str1: string, str2: string): number {
  const matrix = Array(str2.length + 1)
    .fill(null)
    .map(() => Array(str1.length + 1).fill(null));

  for (let i = 0; i <= str1.length; i++) matrix[0][i] = i;
  for (let j = 0; j <= str2.length; j++) matrix[j][0] = j;

  for (let j = 1; j <= str2.length; j++) {
    for (let i = 1; i <= str1.length; i++) {
      const indicator = str1[i - 1] === str2[j - 1] ? 0 : 1;
      matrix[j][i] = Math.min(
        matrix[j][i - 1] + 1,
        matrix[j - 1][i] + 1,
        matrix[j - 1][i - 1] + indicator
      );
    }
  }

  return matrix[str2.length][str1.length];
}

interface HostMatch {
  slug: string;
  title: string;
  similarity: number;
}

let hostsCache: { slug: string; title: string }[] | null = null;
let cacheTimestamp = 0;
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes

async function getHosts() {
  const now = Date.now();

  if (hostsCache && now - cacheTimestamp < CACHE_DURATION) {
    return hostsCache;
  }

  try {
    const response = await cosmic.objects
      .find({
        type: 'regular-hosts',
        status: 'published',
      })
      .props('slug,title')
      .limit(1000);

    hostsCache =
      response.objects?.map((host: any) => ({
        slug: host.slug,
        title: host.title,
      })) || [];

    cacheTimestamp = now;
    return hostsCache;
  } catch (error) {
    console.error('Error fetching hosts for matching:', error);
    return [];
  }
}

export function displayNameToSlug(displayName: string): string {
  return nameToSlug(displayName);
}
