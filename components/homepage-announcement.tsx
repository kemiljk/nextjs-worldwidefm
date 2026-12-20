'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';
import { ArrowUpRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import type { Announcement } from '@/lib/cosmic-types';

export default function HomepageAnnouncement({ announcement }: { announcement: Announcement }) {
  const { id, title, metadata } = announcement;
  const { image, body, button_text, button_url, start_date, end_date } = metadata;
  const key = 'wwfm:announcement:' + id;
  const [visible, setVisible] = useState<string | null>(null);

  useEffect(() => {
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/London' }).format(
      new Date()
    );
    if ((start_date && today < start_date) || (end_date && today > end_date)) return;
    try {
      if (localStorage.getItem(key)) return;
    } catch {
      // Storage can be disabled in private browsing.
    }
    setVisible(key);
  }, [key, start_date, end_date]);

  function dismiss() {
    setVisible(null);
    try {
      localStorage.setItem(key, 'dismissed');
    } catch {
      // The dialog still closes for this visit.
    }
  }

  return (
    <Dialog
      open={visible === key}
      onOpenChange={open => {
        if (!open) dismiss();
      }}
    >
      <DialogContent
        data-testid='homepage-announcement'
        className='max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto gap-5 p-6 [&>button]:bg-background [&>button]:p-3 [&>button]:top-1 [&>button]:right-1'
      >
        <DialogTitle className='font-display text-3xl uppercase pr-6 break-words'>
          {title}
        </DialogTitle>
        {image?.url && (
          <div className='relative aspect-video'>
            <Image src={image.url} alt='' fill unoptimized className='object-cover' />
          </div>
        )}
        <DialogDescription asChild>
          <div
            className='text-base text-foreground break-words'
            dangerouslySetInnerHTML={{ __html: body || '' }}
          />
        </DialogDescription>
        <Button asChild size='lg' className='h-auto min-h-11 whitespace-normal text-center'>
          <a href={button_url} target='_blank' rel='noopener noreferrer' onClick={dismiss}>
            {button_text?.trim() || 'Learn more'} <ArrowUpRight aria-hidden />
            <span className='sr-only'>(opens in a new tab)</span>
          </a>
        </Button>
      </DialogContent>
    </Dialog>
  );
}
