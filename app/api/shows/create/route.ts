import { revalidateEpisodeCaches } from '@/lib/episode-archive';
import { cosmic } from '@/lib/cosmic-config';
import { completeAudioRecoveryAfterCreate } from '@/lib/audio-recovery-after-create';
import { RADIOCULT_FAILURE_CODES } from '@/lib/radiocult-failure';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';

export const maxDuration = 60;

const createShowSchema = z.object({
  title: z.string().min(3),
  description: z.string().optional(),
  hostId: z.string(),
  startDate: z.string(),
  startTime: z.string(),
  duration: z.string(),
  tracklist: z.string().optional(),
  extraDetails: z.string().optional(),
  mixcloudSubmissionNotes: z.string().max(500).optional(),
  tags: z.array(z.string()).default([]),
  featuredOnHomepage: z.boolean().default(false),
  status: z.string().default('draft'),
  radiocult_media_id: z.string().nullable().optional(),
  raw_media_url: z.url().nullable().optional(),
  image: z.any().nullable().optional(),
  location: z.string().optional(),
  isLive: z.boolean().default(false),
  takeover: z.string().optional(),
  audio_recovery: z
    .object({
      failureCode: z.enum(RADIOCULT_FAILURE_CODES),
      fileName: z.string().min(1).max(500),
    })
    .optional(),
});

type EpisodeInsert = {
  type: string;
  title: string;
  slug: string;
  status: string;
  metadata?: Record<string, unknown>;
  thumbnail?: string;
};
function cleanMetadata(metadata: object): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};

  // Relationship fields should be preserved even if empty
  const relationshipFields = ['genres', 'locations', 'regular_hosts', 'takeovers'];

  for (const [key, value] of Object.entries(metadata)) {
    if (value === null || value === undefined) {
      continue;
    }

    if (typeof value === 'string' && value.trim() === '') {
      continue;
    }

    if (Array.isArray(value)) {
      if (value.length === 0 && !relationshipFields.includes(key)) {
        continue;
      }
      cleaned[key] = value;
      continue;
    }

    if (typeof value === 'object' && !Array.isArray(value) && value !== null) {
      const cleanedObj = cleanMetadata(value);
      if (Object.keys(cleanedObj).length > 0) {
        cleaned[key] = cleanedObj;
      }
      continue;
    }

    cleaned[key] = value;
  }

  return cleaned;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const validatedData = createShowSchema.parse(body);

    const respondWithCreatedShow = async (
      object: { id: string; slug: string; [key: string]: unknown },
      storedWithSubmission: boolean,
      details: Record<string, unknown> = {}
    ) => {
      revalidateEpisodeCaches(object.slug, object.id);
      const audioRecovery = await completeAudioRecoveryAfterCreate({
        episode: object,
        showTitle: validatedData.title,
        mediaUrl: validatedData.raw_media_url || undefined,
        pendingRecovery: validatedData.audio_recovery,
        storedWithSubmission,
      });

      return NextResponse.json({
        success: true,
        object,
        ...details,
        ...(audioRecovery ? { audioRecovery } : {}),
      });
    };

    console.log('📥 Show creation request received:', {
      title: validatedData.title,
      hasRadiocultMediaId: !!validatedData.radiocult_media_id,
      radiocultMediaId: validatedData.radiocult_media_id,
      radiocultMediaIdType: typeof validatedData.radiocult_media_id,
      hasImage: !!validatedData.image,
      imageStructure: validatedData.image ? Object.keys(validatedData.image) : null,
    });

    let host: { id: string; title: string; slug: string } | null = null;
    try {
      const hostResponse = await cosmic.objects.findOne({
        type: 'regular-hosts',
        id: validatedData.hostId,
      });
      if (hostResponse && hostResponse.object) {
        host = hostResponse.object;
      }
    } catch (error) {
      console.error('Error fetching host:', error);
    }

    if (!host) {
      return NextResponse.json({ error: 'Host or series not found' }, { status: 404 });
    }

    // Get all available genres from Cosmic (tags field now contains genre IDs)
    let allGenres: { id: string; title: string; slug: string }[] = [];
    try {
      const genresResponse = await cosmic.objects.find({
        type: 'genres',
        props: 'id,slug,title',
        limit: 1000,
      });
      allGenres = genresResponse.objects || [];
    } catch (error) {
      console.error('Error fetching genres:', error);
    }

    const broadcastDate = new Date(`${validatedData.startDate}T${validatedData.startTime}`);

    const broadcastTime = validatedData.startTime;

    let locationObjects: { id: string; slug?: string; title?: string }[] = [];
    if (validatedData.location) {
      console.log(`📍 Processing location slug: "${validatedData.location}"`);

      try {
        const locationResponse = await cosmic.objects
          .find({
            type: 'locations',
            slug: validatedData.location,
          })
          .limit(1);

        if (locationResponse.objects && locationResponse.objects.length > 0) {
          const locationObj = locationResponse.objects[0];
          locationObjects = [locationObj.id];
          console.log(`✅ Location found: "${locationObj.title}" (ID: ${locationObj.id})`);
        } else {
          console.log(`❌ Location not found for slug: "${validatedData.location}"`);
        }
      } catch (error) {
        console.error(`❌ Error finding location: "${validatedData.location}"`, error);
      }
    }

    let takeoverObjects: { id: string; slug?: string; title?: string }[] = [];
    if (validatedData.takeover) {
      console.log(`🎭 Processing takeover ID: "${validatedData.takeover}"`);

      try {
        const takeoverObj = await cosmic.objects.findOne({
          type: 'takeovers',
          id: validatedData.takeover,
        });

        if (takeoverObj && takeoverObj.object) {
          takeoverObjects = [takeoverObj.object.id];
          console.log(
            `✅ Takeover found: "${takeoverObj.object.title}" (ID: ${takeoverObj.object.id})`
          );
        } else {
          console.log(`❌ Takeover not found for ID: "${validatedData.takeover}"`);
        }
      } catch (error) {
        console.error(`❌ Error finding takeover: "${validatedData.takeover}"`, error);
      }
    }

    const genreObjects = [];
    for (const genreId of validatedData.tags) {
      const genre = allGenres.find(g => g.id === genreId);
      if (genre) {
        console.log(`🎵 Adding genre: "${genre.title}" (ID: ${genre.id})`);
        // For Cosmic object relationships, we need to send the ID
        genreObjects.push(genre.id);
        console.log(`✅ Genre added: "${genre.title}" (ID: ${genre.id})`);
      } else {
        console.log(`❌ Genre not found for ID: "${genreId}"`);
      }
    }
    console.log(`📊 Total genres processed: ${genreObjects.length}`);

    const rawMetadata: Record<string, unknown> = {};

    if (validatedData.startDate) {
      rawMetadata.broadcast_date = broadcastDate.toISOString().split('T')[0];
    }
    if (validatedData.startTime) {
      rawMetadata.broadcast_time = broadcastTime;
    }
    if (validatedData.duration) {
      if (validatedData.duration.includes(':')) {
        rawMetadata.duration = validatedData.duration;
      } else {
        rawMetadata.duration = `${validatedData.duration}:00`;
      }
    }

    if (validatedData.description && validatedData.description.trim()) {
      rawMetadata.description = validatedData.description.trim();
    }
    if (validatedData.tracklist) {
      rawMetadata.tracklist = validatedData.tracklist;
    }
    if (validatedData.extraDetails && validatedData.extraDetails.trim()) {
      rawMetadata.body_text = validatedData.extraDetails.trim();
    }
    if (validatedData.mixcloudSubmissionNotes?.trim()) {
      rawMetadata.mixcloud_submission_notes = validatedData.mixcloudSubmissionNotes.trim();
    }

    if (validatedData.featuredOnHomepage) {
      rawMetadata.featured_on_homepage = true;
    }
    rawMetadata.is_live = validatedData.isLive || false;

    if (validatedData.radiocult_media_id) {
      rawMetadata.radiocult_media_id = validatedData.radiocult_media_id;
    }
    if (validatedData.raw_media_url) {
      rawMetadata.raw_media_url = validatedData.raw_media_url;
    }

    // Handle image - store the filename for Cosmic file metafield
    let thumbnailName: string | undefined = undefined;
    if (validatedData.image && validatedData.image.media) {
      rawMetadata.image = validatedData.image.media.name;
      thumbnailName = validatedData.image.media.name;
      console.log(`🖼️ Image uploaded: "${thumbnailName}" (URL: ${validatedData.image.media.url})`);
    }

    let hostObjects: string[] = [];
    if (host) {
      console.log(`👤 Processing host: "${host.title}" (ID: ${host.id})`);
      // For Cosmic object relationships, we need to send the ID, not the full object
      hostObjects = [host.id];
      console.log(`✅ Host added: "${host.title}" (ID: ${host.id})`);
    }

    if (genreObjects.length > 0) {
      rawMetadata.genres = genreObjects;
    }
    if (locationObjects.length > 0) {
      rawMetadata.locations = locationObjects;
    }
    if (hostObjects.length > 0) {
      rawMetadata.regular_hosts = hostObjects;
    }
    if (takeoverObjects.length > 0) {
      rawMetadata.takeovers = takeoverObjects;
    }

    const metadata = rawMetadata;

    console.log(`📋 Final show metadata summary:`);
    console.log(`  - Genres: ${genreObjects.length}`);
    console.log(`  - Locations: ${locationObjects.length}`);
    console.log(`  - Hosts: ${hostObjects.length}`);

    console.log('Creating Cosmic object with metadata:', JSON.stringify(metadata, null, 2));

    try {
      const objectData: EpisodeInsert = {
        type: 'episode',
        title: validatedData.title,
        slug: `${validatedData.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(16)}`,
        status: validatedData.status,
        metadata,
      };

      if (thumbnailName) {
        objectData.thumbnail = thumbnailName;
      }

      try {
        const cosmicResponse = await cosmic.objects.insertOne(objectData);

        return respondWithCreatedShow(cosmicResponse.object, Boolean(validatedData.raw_media_url));
      } catch (firstError) {
        console.error('Cosmic creation error (first attempt):', firstError);

        const msg: string = firstError instanceof Error ? firstError.message : '';
        const match = msg.match(/metafield with key: '([^']+)' is missing/i);
        if (match?.[1] === 'mixcloud_submission_notes') {
          throw new Error('Mixcloud submission notes are not configured in Cosmic');
        }
        if (match && match[1] && !validatedData.mixcloudSubmissionNotes?.trim()) {
          const offendingKey = match[1];
          const stripped = { ...metadata };
          delete stripped[offendingKey];
          console.log(`Retrying after removing unsupported metafield: "${offendingKey}"`);

          const retryData: EpisodeInsert = {
            ...objectData,
            metadata: stripped,
          };

          const retryResponse = await cosmic.objects.insertOne(retryData);
          return respondWithCreatedShow(
            retryResponse.object,
            Boolean(validatedData.raw_media_url && offendingKey !== 'raw_media_url'),
            { warning: `Created without unsupported metafield: ${offendingKey}` }
          );
        }

        throw firstError;
      }
    } catch (cosmicError) {
      console.error('Cosmic creation error:', cosmicError);

      if (
        cosmicError instanceof Error &&
        cosmicError.message.includes('metafield') &&
        !validatedData.mixcloudSubmissionNotes?.trim()
      ) {
        console.log('Retrying with minimal metadata...');

        const rawMinimalMetadata: Record<string, unknown> = {
          featured_on_homepage: false,
          broadcast_date: broadcastDate.toISOString().split('T')[0],
          broadcast_time: broadcastTime,
          duration: validatedData.duration.includes(':')
            ? validatedData.duration
            : `${validatedData.duration}:00`,
          source: 'user-created',
          radiocult_synced: false,
          is_live: validatedData.isLive || false,
        };

        if (validatedData.description) {
          rawMinimalMetadata.description = validatedData.description;
        }

        if (validatedData.radiocult_media_id) {
          rawMinimalMetadata.radiocult_media_id = validatedData.radiocult_media_id;
        }
        if (validatedData.raw_media_url) {
          rawMinimalMetadata.raw_media_url = validatedData.raw_media_url;
        }

        const minimalMetadata = cleanMetadata(rawMinimalMetadata);

        try {
          const retryData: EpisodeInsert = {
            type: 'episode',
            title: validatedData.title,
            slug: `${validatedData.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(16)}`,
            status: validatedData.status,
            metadata: minimalMetadata,
          };

          if (thumbnailName) {
            retryData.thumbnail = thumbnailName;
          }

          const retryResponse = await cosmic.objects.insertOne(retryData);

          return respondWithCreatedShow(
            retryResponse.object,
            Boolean(validatedData.raw_media_url),
            { warning: 'Show created with minimal metadata due to object type constraints' }
          );
        } catch (secondError) {
          console.error('Second retry failed, creating basic object:', secondError);

          const basicData: EpisodeInsert = {
            type: 'episode',
            title: validatedData.title,
            slug: `${validatedData.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(16)}`,
            status: validatedData.status,
          };

          if (thumbnailName) {
            basicData.thumbnail = thumbnailName;
          }

          const basicResponse = await cosmic.objects.insertOne(basicData);

          return respondWithCreatedShow(basicResponse.object, false, {
            warning:
              'Show created with title only - Cosmic object type needs metafield configuration',
            note: "To store full show data, please configure the 'episode' object type in Cosmic with required metafields like: broadcast_date, broadcast_time, broadcast_day, duration, radiocult_artist_id, etc.",
          });
        }
      }

      throw cosmicError;
    }
  } catch (error) {
    console.error('Error creating show:', error);

    if (error instanceof z.ZodError) {
      return NextResponse.json(
        {
          error: 'Validation error',
          details: error.issues,
        },
        { status: 400 }
      );
    }

    return NextResponse.json({ error: 'Failed to create show' }, { status: 500 });
  }
}
