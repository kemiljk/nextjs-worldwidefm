import { put, del, head, list } from '@vercel/blob';

/**
 * Vercel Blob Client Utilities
 *
 * Vercel Blob provides simple object storage integrated with your Vercel project.
 * Pro plan includes 5 GB storage and 100 GB transfer/month.
 *
 * Required environment variable:
 *   BLOB_READ_WRITE_TOKEN - Get from Vercel Dashboard > Storage > Create Blob Store
 *
 * The token is automatically available in Vercel deployments once you create a Blob store.
 */

export { put, del, head, list };

export function generateEpisodeImagePath(slug: string, originalFilename?: string): string {
  const ext = (originalFilename || 'image.jpg').split('.').pop()?.toLowerCase() || 'jpg';
  return `episodes/${slug}.${ext}`;
}

export function isVercelBlobUrl(url: string): boolean {
  if (!url) return false;
  return (
    url.includes('.public.blob.vercel-storage.com') || url.includes('.blob.vercel-storage.com')
  );
}

export function isCosmicUrl(url: string): boolean {
  if (!url) return false;
  return (
    url.includes('imgix.cosmicjs.com') ||
    url.includes('cdn.cosmicjs.com') ||
    url.includes('cosmic-s3.imgix.net')
  );
}
