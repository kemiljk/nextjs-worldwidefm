'use client';

import { useState, useEffect, useRef } from 'react';
import { Dialog, DialogContent, DialogClose, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge, badgeVariants } from '@/components/ui/badge';
import {
  X,
  Check,
  Search,
  Minus,
  Music2,
  Newspaper,
  Video,
  Loader,
  AlertCircle,
  MicVocal,
  Users,
  SlidersHorizontal,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import Link from 'next/link';
import { format } from 'date-fns';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useDebounce } from '@/hooks/use-debounce';
import { useInView } from 'react-intersection-observer';
import { Combobox } from '@/components/ui/combobox';
import { Skeleton } from '@/components/ui/skeleton';
import { SEARCH_INITIAL_SIZE, SEARCH_PAGE_SIZE } from '@/lib/search-query';
import styles from './search-dialog.module.css';

type SearchFacet = { id: string; title: string; slug: string };
type SearchResult = {
  id: string;
  slug: string;
  title: string;
  created_at: string;
  metadata?: {
    broadcast_date?: string;
    date?: string;
    genres?: SearchFacet[];
    categories?: SearchFacet[];
    hosts?: SearchFacet[];
  };
};
interface SearchDialogProps {
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const typeLabels: Record<string, { label: string; icon: React.ElementType; color: string }> = {
  episodes: { label: 'Latest Shows', icon: Music2, color: 'text-foreground' },
  posts: { label: 'Editorial', icon: Newspaper, color: 'text-foreground' },
  videos: { label: 'Video', icon: Video, color: 'text-foreground' },
  takeovers: { label: 'Takeovers', icon: MicVocal, color: 'text-foreground' },
  'hosts-series': { label: 'Hosts & Series', icon: Users, color: 'text-foreground' },
};

async function fetchSearchPage(
  key: string,
  offset: number,
  limit: number,
  signal: AbortSignal,
  after?: string | null
) {
  const { type, q, genre, location, host } = JSON.parse(key);
  const params = new URLSearchParams({ type, q, offset: String(offset), limit: String(limit) });
  if (after) params.set('after', after);
  for (const [name, values] of Object.entries({ genre, location, host })) {
    for (const value of values as string[]) params.append(name, value);
  }
  const response = await fetch(`/api/search?${params}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
  if (!response.ok) throw new Error('Search is temporarily unavailable. Please try again.');
  return response.json() as Promise<{
    results: SearchResult[];
    hasNext: boolean;
    nextCursor: string | null;
  }>;
}

export default function SearchDialog({ open, onOpenChange, triggerRef }: SearchDialogProps) {
  const [activeFilters, setActiveFilters] = useState<string[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearchTerm = useDebounce(searchTerm, 150);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [retryVersion, setRetryVersion] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasNext, setHasNext] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [availableTypes] = useState<string[]>([
    'hosts-series',
    'episodes',
    'posts',
    'videos',
    'takeovers',
  ]);
  const [canonicalGenres, setCanonicalGenres] = useState<SearchFacet[]>([]);
  const [availableFilters, setAvailableFilters] = useState<{
    genres: SearchFacet[];
    locations: SearchFacet[];
    hosts: SearchFacet[];
  }>({
    genres: [],
    hosts: [],
    locations: [],
  });
  const [selectedGenres, setSelectedGenres] = useState<string[]>([]);
  const [selectedLocations, setSelectedLocations] = useState<string[]>([]);
  const [selectedHosts, setSelectedHosts] = useState<string[]>([]);

  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen) {
      setSearchTerm('');
      setSelectedGenres([]);
      setSelectedLocations([]);
      setSelectedHosts([]);
      setActiveFilters([]);
      setResults([]);
      setHasNext(true);
      setShowFilters(false);
    } else {
      // Ensure a clean fetch when reopening
      setHasNext(true);
    }
    onOpenChange(isOpen);
  };
  const filtersLoadedAt = useRef(0);
  const [filterError, setFilterError] = useState<string | null>(null);
  const [filterRetry, setFilterRetry] = useState(0);
  // On mobile: showFilters = false means show results, true means show filters overlay.
  const [showFilters, setShowFilters] = useState(false);
  const { ref: observerTarget, inView } = useInView({
    threshold: 0.1,
    rootMargin: '100px',
  });
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const mobileSearchInputRef = useRef<HTMLInputElement>(null);
  const desktopSearchInputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const requestIdRef = useRef<number>(0);
  const resultsCacheRef = useRef<
    Map<
      string,
      { results: SearchResult[]; hasNext: boolean; nextCursor: string | null; cachedAt: number }
    >
  >(new Map());
  const controllerRef = useRef<AbortController | null>(null);
  const loadingMoreRef = useRef(false);
  const initialPendingRef = useRef(false);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const PAGE_SIZE = SEARCH_PAGE_SIZE;

  // iOS keeps the layout viewport tall when the keyboard opens. Fit the dialog
  // to the visual viewport so its input, close control and results stay reachable.
  useEffect(() => {
    if (!open) return;
    const viewport = window.visualViewport;
    const updateViewport = () => {
      dialogRef.current?.style.setProperty(
        '--search-height',
        `${viewport?.height ?? window.innerHeight}px`
      );
      dialogRef.current?.style.setProperty('--search-top', `${viewport?.offsetTop ?? 0}px`);
    };
    updateViewport();
    viewport?.addEventListener('resize', updateViewport);
    viewport?.addEventListener('scroll', updateViewport);
    window.addEventListener('resize', updateViewport);
    return () => {
      viewport?.removeEventListener('resize', updateViewport);
      viewport?.removeEventListener('scroll', updateViewport);
      window.removeEventListener('resize', updateViewport);
    };
  }, [open]);

  // One cancellable application request, refreshed on reopen after a minute.
  useEffect(() => {
    if (!open || Date.now() - filtersLoadedAt.current < 60_000) return;
    const controller = new AbortController();
    setFilterError(null);
    void fetch('/api/search/filters', {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
    })
      .then(async response => {
        if (!response.ok) throw new Error('Filters are temporarily unavailable.');
        const filters = await response.json();
        if (controller.signal.aborted) return;
        setAvailableFilters(filters);
        setCanonicalGenres(filters.genres);
        filtersLoadedAt.current = Date.now();
      })
      .catch(() => {
        if (!controller.signal.aborted) setFilterError('Filters are temporarily unavailable.');
      });
    return () => controller.abort();
  }, [open, filterRetry]);

  const selectedType =
    activeFilters.find(f => Object.keys(typeLabels).includes(f)) || 'hosts-series';

  const requestKey = JSON.stringify({
    type: selectedType,
    q: debouncedSearchTerm.trim(),
    genre: selectedGenres,
    location: selectedLocations,
    host: selectedHosts,
  });

  // Each query owns one controller, including all of its subsequent pages.
  // GET requests run independently of the server-action queue and can be cancelled.
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    const requestId = ++requestIdRef.current;
    loadingMoreRef.current = false;
    initialPendingRef.current = true;
    setIsLoadingMore(false);
    setSearchError(null);
    const query = JSON.parse(requestKey);
    const cached = resultsCacheRef.current.get(requestKey);
    const hasFilters = query.genre.length || query.location.length || query.host.length;

    async function search() {
      if (query.q.length === 1 && !hasFilters) {
        initialPendingRef.current = false;
        setResults([]);
        setHasNext(false);
        setIsLoading(false);
        return;
      }
      if (cached && Date.now() - cached.cachedAt < 60_000) {
        initialPendingRef.current = false;
        setLoadedKey(requestKey);
        setResults(cached.results);
        setHasNext(cached.hasNext);
        setNextCursor(cached.nextCursor);
        setIsLoading(false);
        return;
      }
      setIsLoading(true);
      setResults([]);
      setHasNext(false);
      try {
        const page = await fetchSearchPage(requestKey, 0, SEARCH_INITIAL_SIZE, controller.signal);
        if (controller.signal.aborted || requestId !== requestIdRef.current) return;
        if (resultsCacheRef.current.size >= 30) {
          const oldest = resultsCacheRef.current.keys().next().value;
          if (oldest !== undefined) resultsCacheRef.current.delete(oldest);
        }
        resultsCacheRef.current.set(requestKey, { ...page, cachedAt: Date.now() });
        setLoadedKey(requestKey);
        setResults(page.results);
        setHasNext(page.hasNext);
        setNextCursor(page.nextCursor);
      } catch (error) {
        if (!controller.signal.aborted && requestId === requestIdRef.current) {
          setSearchError(
            error instanceof Error ? error.message : 'Search is temporarily unavailable.'
          );
        }
      } finally {
        if (!controller.signal.aborted && requestId === requestIdRef.current) {
          initialPendingRef.current = false;
          setIsLoading(false);
        }
      }
    }
    void search();
    return () => controller.abort();
  }, [open, requestKey, retryVersion]);

  useEffect(() => {
    const controller = controllerRef.current;
    if (
      !open ||
      !inView ||
      !hasNext ||
      isLoading ||
      loadingMoreRef.current ||
      initialPendingRef.current ||
      loadedKey !== requestKey ||
      !controller ||
      controller.signal.aborted
    )
      return;
    const requestId = requestIdRef.current;
    loadingMoreRef.current = true;
    setIsLoadingMore(true);
    // Continue after the last result so equal broadcast dates cannot shift page boundaries.
    void fetchSearchPage(requestKey, results.length, PAGE_SIZE, controller.signal, nextCursor)
      .then(page => {
        if (controller.signal.aborted || requestId !== requestIdRef.current) return;
        setResults(previous => [...previous, ...page.results]);
        setHasNext(page.hasNext);
        setNextCursor(page.nextCursor);
      })
      .catch(error => {
        if (controller.signal.aborted || requestId !== requestIdRef.current) return;
        setSearchError(error instanceof Error ? error.message : 'Could not load more results.');
        setHasNext(false);
      })
      .finally(() => {
        if (controller.signal.aborted || requestId !== requestIdRef.current) return;
        loadingMoreRef.current = false;
        setIsLoadingMore(false);
      });
  }, [
    open,
    inView,
    hasNext,
    isLoading,
    requestKey,
    loadedKey,
    results.length,
    nextCursor,
    PAGE_SIZE,
  ]);

  const handleFilterToggle = (filter: { type: string; slug: string }) => {
    if (filter.type === 'types') {
      setActiveFilters(prev => {
        return prev.includes(filter.slug)
          ? prev.filter(f => f !== filter.slug)
          : [filter.slug, ...prev.filter(f => !Object.keys(typeLabels).includes(f))];
      });
    }
  };

  const clearAllFilters = () => {
    setActiveFilters([]);
    setSelectedGenres([]);
    setSelectedLocations([]);
    setSelectedHosts([]);
    setSearchTerm('');
    setResults([]);
    setHasNext(true);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        ref={dialogRef}
        aria-describedby={undefined}
        onCloseAutoFocus={event => {
          event.preventDefault();
          triggerRef.current?.focus({ preventScroll: true });
        }}
        onOpenAutoFocus={event => {
          event.preventDefault();
          if (window.matchMedia('(min-width: 640px)').matches) {
            desktopSearchInputRef.current?.focus({ preventScroll: true });
          } else {
            dialogRef.current?.focus({ preventScroll: true });
          }
        }}
        className={cn(
          'max-w-[90vw] h-[80vh] p-0 gap-0 overflow-hidden translate-x-0 translate-y-0 sm:-translate-x-1/2 sm:-translate-y-1/2',
          styles.dialog
        )}
      >
        <DialogTitle className='sr-only'>Search Worldwide FM</DialogTitle>
        <div className='flex h-full overflow-hidden relative flex-col'>
          <div className='sm:hidden shrink-0 border-b bg-background'>
            <div className='flex items-center justify-between pl-4 pr-2'>
              <span className='font-mono text-sm uppercase'>Search Worldwide FM</span>
              <DialogClose
                className='flex min-h-11 min-w-11 items-center justify-center'
                aria-label='Close search'
              >
                <X className='h-5 w-5' />
              </DialogClose>
            </div>
            <form
              role='search'
              onSubmit={event => {
                event.preventDefault();
                mobileSearchInputRef.current?.blur();
              }}
              className='flex items-center gap-2 px-4 pb-3'
            >
              <div className='flex min-w-0 flex-1 items-center border px-3'>
                <Search className='h-4 w-4 shrink-0 text-muted-foreground' />
                <Input
                  ref={mobileSearchInputRef}
                  aria-label='Search'
                  placeholder='Search'
                  enterKeyHint='search'
                  autoComplete='off'
                  autoCorrect='off'
                  spellCheck={false}
                  className='min-w-0 h-11 border-none pl-2 font-mono text-[16px] focus-visible:ring-0 focus-visible:ring-offset-0'
                  value={searchTerm}
                  onChange={event => setSearchTerm(event.target.value)}
                />
              </div>
              <Button
                variant='outline'
                type='button'
                className='h-11 shrink-0 gap-2 px-3'
                aria-label={showFilters ? 'Show results' : 'Edit filters'}
                aria-expanded={showFilters}
                onClick={() => {
                  mobileSearchInputRef.current?.blur();
                  setShowFilters(value => !value);
                }}
              >
                <SlidersHorizontal className='h-4 w-4' />
                <span className='text-xs'>{showFilters ? 'Done' : 'Filters'}</span>
              </Button>
            </form>
          </div>

          <div className='hidden sm:block border-b border-almostblack dark:border-white shrink-0 w-full bg-background'>
            <form
              onSubmit={e => {
                e.preventDefault();
              }}
              className='flex gap-2'
            >
              <div className='px-4 h-12 items-center flex flex-1 pr-12'>
                <Search className='h-4 w-4 text-muted-foreground' />
                <Input
                  ref={desktopSearchInputRef}
                  placeholder='Search'
                  aria-label='Search'
                  className='border-none pl-4 font-mono text-m8 uppercase focus-visible:ring-0'
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                />
              </div>
            </form>
          </div>

          <div className='flex flex-1 w-full min-h-0 relative overflow-hidden'>
            <div
              className={cn(
                'w-full sm:w-[35%] md:w-[30%] lg:w-[25%] border-r bg-background relative inset-y-0 left-0 z-30 sm:relative transition-transform duration-200 ease-in-out',
                'sm:static absolute h-full',
                showFilters ? 'translate-x-0 block' : '-translate-x-full hidden',
                'sm:translate-x-0 sm:block'
              )}
            >
              <div className={cn('flex flex-col h-full', 'sm:mt-0', 'mt-0')}>
                <div className='px-4 py-3'>
                  <div className='flex h-4 items-center justify-between'>
                    <h3 className='font-mono uppercase text-m8'>Filters</h3>
                    <div className='flex items-center gap-2'>
                      {(activeFilters.length > 0 ||
                        selectedGenres.length > 0 ||
                        selectedLocations.length > 0 ||
                        selectedHosts.length > 0) && (
                        <Button
                          variant='outline'
                          size='sm'
                          className='hidden sm:block rounded-full text-[12px]'
                          onClick={clearAllFilters}
                        >
                          Clear all
                        </Button>
                      )}
                      {(activeFilters.length > 0 ||
                        selectedGenres.length > 0 ||
                        selectedLocations.length > 0 ||
                        selectedHosts.length > 0) && (
                        <Button
                          variant='none'
                          size='icon'
                          className='sm:hidden'
                          onClick={clearAllFilters}
                        >
                          <Minus className='h-4 w-4' />
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
                <div className='overflow-y-auto h-full bg-background hide-scrollbar'>
                  <div className='px-4 py-4 space-y-4'>
                    <div className='border-b border-almostblack dark:border-white pb-4'>
                      <div className='space-y-2'>
                        {availableTypes.map(type => {
                          const { label, icon: Icon } = typeLabels[type];
                          return (
                            <button
                              key={type}
                              aria-pressed={selectedType === type}
                              onClick={() => handleFilterToggle({ type: 'types', slug: type })}
                              className={cn(
                                'min-h-11 uppercase font-mono gap-3 rounded-full flex items-center px-3 py-2 w-full',
                                selectedType === type
                                  ? 'bg-accent text-accent-foreground'
                                  : 'hover:bg-accent/100 hover:text-white hover:cursor-pointer'
                              )}
                            >
                              <Icon className='h-4 w-4' />
                              <span className='text-m8 leading-none'>{label}</span>
                              {selectedType === type && (
                                <Check className='ml-auto size-4' aria-hidden='true' />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    {filterError && (
                      <div role='alert' className='space-y-2 text-sm'>
                        <p>{filterError}</p>
                        <Button
                          variant='outline'
                          onClick={() => setFilterRetry(value => value + 1)}
                        >
                          Retry filters
                        </Button>
                      </div>
                    )}
                    {(selectedType === 'episodes' ||
                      selectedType === 'takeovers' ||
                      selectedType === 'hosts-series') && (
                      <div className='space-y-3'>
                        {canonicalGenres.length > 0 && (
                          <div>
                            <label className='block text-sm font-mono uppercase text-m8 mb-2'>
                              Genre
                            </label>
                            <Combobox
                              options={canonicalGenres.map(genre => ({
                                value: genre.id,
                                label: genre.title.toUpperCase(),
                              }))}
                              value={selectedGenres}
                              onValueChange={setSelectedGenres}
                              placeholder='Genres'
                              searchPlaceholder='Search genres...'
                              emptyMessage='No genres found.'
                              className='w-full'
                            />
                          </div>
                        )}
                        {availableFilters.locations && availableFilters.locations.length > 0 && (
                          <div>
                            <label className='block text-sm font-mono uppercase text-m8 mb-2'>
                              Location
                            </label>
                            <Combobox
                              options={availableFilters.locations.map(location => ({
                                value: location.id,
                                label: location.title.toUpperCase(),
                              }))}
                              value={selectedLocations}
                              onValueChange={setSelectedLocations}
                              placeholder='Locations'
                              searchPlaceholder='Search locations...'
                              emptyMessage='No locations found.'
                              className='w-full'
                            />
                          </div>
                        )}
                        {(selectedType === 'episodes' || selectedType === 'takeovers') &&
                          availableFilters.hosts &&
                          availableFilters.hosts.length > 0 && (
                            <div>
                              <label className='block text-sm font-mono uppercase text-m8 mb-2'>
                                Hosts
                              </label>
                              <Combobox
                                options={availableFilters.hosts.map(host => ({
                                  value: host.id,
                                  label: host.title.toUpperCase(),
                                }))}
                                value={selectedHosts}
                                onValueChange={setSelectedHosts}
                                placeholder='Hosts'
                                searchPlaceholder='Search hosts...'
                                emptyMessage='No hosts found.'
                                className='w-full'
                              />
                            </div>
                          )}
                      </div>
                    )}
                    {(selectedGenres.length > 0 ||
                      selectedLocations.length > 0 ||
                      selectedHosts.length > 0) && (
                      <div className='pt-4 border-t border-almostblack/20 dark:border-white/20'>
                        <label className='block text-sm font-mono uppercase text-m8 mb-2'>
                          Active Filters
                        </label>
                        <div className='flex flex-wrap gap-2'>
                          {selectedGenres.map(genreId => {
                            const genre = canonicalGenres.find(g => g.id === genreId);
                            return genre ? (
                              <button
                                key={`genre-${genreId}`}
                                type='button'
                                aria-label={`Remove ${genre.title} filter`}
                                className={cn(
                                  badgeVariants({ variant: 'secondary' }),
                                  'group flex items-center gap-1 pr-1 bg-almostblack text-white dark:bg-white dark:text-almostblack cursor-pointer hover:bg-almostblack/80 dark:hover:bg-white/80'
                                )}
                                onClick={() =>
                                  setSelectedGenres(prev => prev.filter(id => id !== genreId))
                                }
                              >
                                <span className='text-m8 uppercase'>{genre.title}</span>
                                <X className='h-3 w-3 opacity-60 group-hover:opacity-100' />
                              </button>
                            ) : null;
                          })}
                          {selectedLocations.map(locationId => {
                            const location = availableFilters.locations?.find(
                              l => l.id === locationId
                            );
                            return location ? (
                              <button
                                key={`location-${locationId}`}
                                type='button'
                                aria-label={`Remove ${location.title} filter`}
                                className={cn(
                                  badgeVariants({ variant: 'secondary' }),
                                  'group flex items-center gap-1 pr-1 bg-almostblack text-white dark:bg-white dark:text-almostblack cursor-pointer hover:bg-almostblack/80 dark:hover:bg-white/80'
                                )}
                                onClick={() =>
                                  setSelectedLocations(prev => prev.filter(id => id !== locationId))
                                }
                              >
                                <span className='text-m8 uppercase'>{location.title}</span>
                                <X className='h-3 w-3 opacity-60 group-hover:opacity-100' />
                              </button>
                            ) : null;
                          })}
                          {selectedHosts.map(hostId => {
                            const host = availableFilters.hosts?.find(h => h.id === hostId);
                            return host ? (
                              <button
                                key={`host-${hostId}`}
                                type='button'
                                aria-label={`Remove ${host.title} filter`}
                                className={cn(
                                  badgeVariants({ variant: 'secondary' }),
                                  'group flex items-center gap-1 pr-1 bg-almostblack text-white dark:bg-white dark:text-almostblack cursor-pointer hover:bg-almostblack/80 dark:hover:bg-white/80'
                                )}
                                onClick={() =>
                                  setSelectedHosts(prev => prev.filter(id => id !== hostId))
                                }
                              >
                                <span className='text-m8 uppercase'>{host.title}</span>
                                <X className='h-3 w-3 opacity-60 group-hover:opacity-100' />
                              </button>
                            ) : null;
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div
              className={cn(
                'flex flex-1 w-full justify-left flex-col min-w-0 min-h-0 overflow-hidden transition-all duration-200',
                'sm:static absolute h-full left-0',
                !showFilters ? 'translate-x-0 block' : 'translate-x-full hidden',
                'sm:translate-x-0 sm:block'
              )}
            >
              <ScrollArea
                className='flex-1 w-full hide-scrollbar min-h-0 h-full'
                ref={scrollAreaRef}
              >
                <div className='p-4 sm:p-8 space-y-4 sm:space-y-6 min-h-0' aria-busy={isLoading}>
                  {searchError && (
                    <div role='alert' className='space-y-3 text-sm'>
                      <p>{searchError}</p>
                      <Button
                        variant='outline'
                        onClick={() => {
                          resultsCacheRef.current.delete(requestKey);
                          setRetryVersion(value => value + 1);
                        }}
                      >
                        Try again
                      </Button>
                    </div>
                  )}
                  {results.length > 0 ? (
                    <>
                      {results.map((result, idx) => {
                        const TypeIcon =
                          typeLabels[selectedType as keyof typeof typeLabels]?.icon || Music2;
                        const typeLabel =
                          typeLabels[selectedType as keyof typeof typeLabels]?.label || 'Content';

                        let linkHref = '';
                        switch (selectedType) {
                          case 'episodes':
                            linkHref = `/episode/${result.slug}`;
                            break;
                          case 'posts':
                            linkHref = `/editorial/${result.slug}`;
                            break;
                          case 'videos':
                            linkHref = `/videos/${result.slug}`;
                            break;
                          case 'takeovers':
                            linkHref = `/takeovers/${result.slug}`;
                            break;
                          case 'hosts-series':
                            linkHref = `/hosts/${result.slug}`;
                            break;
                          default:
                            linkHref = `/episode/${result.slug}`;
                        }

                        const formattedDate =
                          result.metadata?.broadcast_date ||
                          result.metadata?.date ||
                          result.created_at
                            ? format(
                                new Date(
                                  result.metadata?.broadcast_date ||
                                    result.metadata?.date ||
                                    result.created_at
                                ),
                                'MMM d, yyyy'
                              )
                            : null;

                        const genres =
                          selectedType === 'episodes' &&
                          Array.isArray(result.metadata?.genres) &&
                          result.metadata.genres.length > 0
                            ? result.metadata.genres
                            : null;

                        const categories =
                          (selectedType === 'posts' || selectedType === 'videos') &&
                          Array.isArray(result.metadata?.categories) &&
                          result.metadata.categories.length > 0
                            ? result.metadata.categories
                            : null;

                        const hosts =
                          selectedType === 'takeovers' &&
                          Array.isArray(result.metadata?.hosts) &&
                          result.metadata.hosts.length > 0
                            ? result.metadata.hosts
                            : null;

                        return (
                          <Link
                            key={`${result.id}-${result.slug}-${idx}`}
                            href={linkHref}
                            onClick={() => onOpenChange(false)}
                            className='group block w-full'
                          >
                            <div className='flex sm:hidden flex-col w-full pb-4 gap-1'>
                              <div className='flex items-center justify-between'>
                                <div className='flex items-center gap-2 text-[10px] text-muted-foreground'>
                                  <TypeIcon className='w-3 h-3 text-foreground' />
                                  <span>{typeLabel}</span>
                                </div>
                                {formattedDate && (
                                  <span className='text-[10px] text-muted-foreground'>
                                    {formattedDate}
                                  </span>
                                )}
                              </div>
                              <h3 className='text-[16px] font-mono uppercase leading-snug break-words'>
                                {result.title}
                              </h3>
                              {(genres || categories || hosts) && (
                                <div className='flex flex-row flex-wrap gap-1 mt-1'>
                                  {genres?.map(genre => (
                                    <Badge
                                      key={genre.id}
                                      variant='outline'
                                      className='text-[10px] py-0 h-5 uppercase'
                                    >
                                      {genre.title}
                                    </Badge>
                                  ))}
                                  {categories?.map(category => (
                                    <Badge
                                      key={category.id}
                                      variant='outline'
                                      className='text-[10px] py-0 h-5 uppercase'
                                    >
                                      {category.title}
                                    </Badge>
                                  ))}
                                  {hosts?.map(host => (
                                    <Badge
                                      key={host.id}
                                      variant='outline'
                                      className='text-[10px] py-0 h-5 uppercase'
                                    >
                                      {host.title}
                                    </Badge>
                                  ))}
                                </div>
                              )}
                            </div>

                            <div className='hidden sm:flex flex-col w-full pb-6 gap-2'>
                              <div className='flex items-center justify-between'>
                                <div className='flex items-center gap-2 text-m8 text-muted-foreground'>
                                  <TypeIcon className='w-3 h-3 text-foreground' />
                                  <span>{typeLabel}</span>
                                </div>
                                {formattedDate && (
                                  <span className='text-m8 text-muted-foreground'>
                                    {formattedDate}
                                  </span>
                                )}
                              </div>
                              <div className='flex items-center justify-between gap-4'>
                                <h3 className='text-[16px] sm:text-[18px] font-mono uppercase flex-1 min-w-0'>
                                  {result.title}
                                </h3>
                                {(genres || categories || hosts) && (
                                  <div className='flex flex-row flex-wrap gap-1 shrink-0'>
                                    {genres?.map(genre => (
                                      <Badge
                                        key={genre.id}
                                        variant='outline'
                                        className='text-m8 uppercase'
                                      >
                                        {genre.title}
                                      </Badge>
                                    ))}
                                    {categories?.map(category => (
                                      <Badge
                                        key={category.id}
                                        variant='outline'
                                        className='text-m8 uppercase'
                                      >
                                        {category.title}
                                      </Badge>
                                    ))}
                                    {hosts?.map(host => (
                                      <Badge
                                        key={host.id}
                                        variant='outline'
                                        className='text-m8 uppercase'
                                      >
                                        {host.title}
                                      </Badge>
                                    ))}
                                  </div>
                                )}
                              </div>
                            </div>
                            {idx < results.length - 1 && (
                              <div className='border-b border-default w-full' />
                            )}
                          </Link>
                        );
                      })}
                      <div
                        ref={hasNext ? observerTarget : undefined}
                        className='h-8 w-full flex items-center justify-center py-4'
                      >
                        {isLoadingMore && <Loader className='h-4 w-4 animate-spin' />}
                      </div>
                    </>
                  ) : isLoading ? (
                    <div className='space-y-6'>
                      {[...Array(5)].map((_, i) => (
                        <div key={i} className='flex flex-col w-full pb-6 gap-2'>
                          <div className='flex items-center justify-between'>
                            <Skeleton className='h-4 w-24' />
                            <Skeleton className='h-4 w-20' />
                          </div>
                          <div className='flex items-center justify-between gap-4'>
                            <Skeleton className='h-6 w-3/4' />
                            <Skeleton className='h-5 w-16' />
                          </div>
                          {i < 4 && <div className='border-b border-default w-full mt-4' />}
                        </div>
                      ))}
                    </div>
                  ) : searchError ? null : (
                    <div className='flex flex-col items-center justify-center uppercase py-12 text-center'>
                      <AlertCircle className='h-6 w-6 mb-4 text-muted-foreground' />
                      <p className='text-muted-foreground font-mono text-m8'>No results found</p>
                    </div>
                  )}
                </div>
              </ScrollArea>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
