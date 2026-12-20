'use client';

import { ReactNode } from 'react';
import { ThemeProvider } from './theme-provider';
import { AuthProvider } from '@/cosmic/blocks/user-management/AuthContext';
import { MediaPlayerProvider } from './media-player-provider';
import PlausibleProvider from 'next-plausible';

interface ProvidersProps {
  children: ReactNode;
}

export function Providers({ children }: ProvidersProps) {
  return (
    <PlausibleProvider src='https://plausible.io/js/pa-mMJfUPavtzYP6cwrQkOY1.js'>
      <ThemeProvider
        attribute='class'
        defaultTheme='system'
        enableSystem
        disableTransitionOnChange
        storageKey='worldwidefm-theme'
      >
        <AuthProvider>
          <MediaPlayerProvider>{children}</MediaPlayerProvider>
        </AuthProvider>
      </ThemeProvider>
    </PlausibleProvider>
  );
}
