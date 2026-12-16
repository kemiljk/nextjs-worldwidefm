import { createBucketClient } from '@cosmicjs/sdk';

const cosmic = createBucketClient({
  bucketSlug: process.env.NEXT_PUBLIC_COSMIC_BUCKET_SLUG!,
  readKey: process.env.COSMIC_READ_KEY || process.env.NEXT_PUBLIC_COSMIC_READ_KEY!,
  writeKey: process.env.COSMIC_WRITE_KEY!,
});

const fields = [
  { title: 'Button text', key: 'button_text', type: 'text' },
  {
    title: 'Button URL',
    key: 'button_url',
    type: 'text',
    helptext: 'Enter a full https:// link to enable the pop-up.',
  },
  {
    title: 'Start date',
    key: 'start_date',
    type: 'date',
    helptext: 'First day to show the pop-up (London time). Leave blank to start immediately.',
  },
  {
    title: 'End date',
    key: 'end_date',
    type: 'date',
    helptext: 'Last day to show the pop-up (London time). Leave blank for no end date.',
  },
];

async function readFields() {
  return (await cosmic.objectTypes.findOne('announcements')).object_type.metafields as {
    key: string;
    type: string;
  }[];
}

async function main() {
  const existing = await readFields();
  const additions = fields.filter(field => {
    const current = existing.find(item => item.key === field.key);
    if (current && current.type !== field.type)
      throw new Error('Unexpected field type for ' + field.key);
    return !current;
  });
  if (additions.length && process.argv.includes('--apply')) {
    await cosmic.objectTypes.updateOne('announcements', {
      metafields: [...existing, ...additions],
    });
    const updated = await readFields();
    for (const field of [...existing, ...fields]) {
      if (!updated.some(item => item.key === field.key && item.type === field.type))
        throw new Error('Missing field ' + field.key);
    }
    console.log(
      'Verified fields',
      updated.map(field => field.key)
    );
  } else {
    console.log(
      'Fields to add',
      additions.map(field => field.key)
    );
  }
}
void main();
