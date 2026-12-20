'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Menu, User, X } from 'lucide-react';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar';
import DiscordButton from './discord-button';
import Logo from './logo';
import { SearchButton } from './search/search-button';
import { useAuth } from '@/cosmic/blocks/user-management/AuthContext';
import { getUserData } from '@/cosmic/blocks/user-management/actions';
import clsx from 'clsx';
import { SocialIcons } from './social-icons';
import type { ResolvedSocialLink } from '@/lib/social-links';

type NavItem = {
  name?: string;
  title?: string;
  link?: string;
  url?: string;
};

interface NavbarProps {
  navItems: NavItem[];
  initialUser?: {
    id: string;
    name: string;
    email: string;
    image?: string;
  } | null;
  socialLinks?: ResolvedSocialLink[];
}

export default function Navbar({ navItems, initialUser = null, socialLinks = [] }: NavbarProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [userData, setUserData] = useState<{
    metadata?: {
      avatar?: { imgix_url?: string; url?: string };
      first_name?: string;
      last_name?: string;
    };
  } | null>(null);
  const { user: contextUser } = useAuth();
  const user = contextUser ?? initialUser;
  const userId = user?.id;

  useEffect(() => {
    if (userId) {
      getUserData(userId)
        .then(response => {
          if (response.data) {
            setUserData(response.data);
          }
        })
        .catch(error => console.error('Error fetching user data:', error));
    } else {
      setUserData(null);
    }
  }, [userId]);

  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth >= 768) {
        // md breakpoint
        setIsOpen(false);
      }
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Helper to get item name (handles both 'name' and 'title' properties from CMS)
  const getItemName = (item: NavItem): string => item.name || item.title || '';
  // Helper to get item link (handles both 'link' and 'url' properties from CMS)
  const getItemLink = (item: NavItem): string => item.link || item.url || '/';

  const processedNavItems = navItems.map(item => {
    const itemName = getItemName(item);
    const itemLink = getItemLink(item);

    const normalizedName = itemName.toLowerCase().trim();
    if (normalizedName === 'log in' || normalizedName === 'login') {
      const newItem = {
        ...item,
        name: user ? '' : itemName,
        link: user ? '/dashboard' : itemLink,
        showAsAvatar: !!user,
      };
      if (user) {
        console.log('[Navbar] Profile link generated:', newItem.link);
      }
      return newItem;
    }
    return {
      ...item,
      name: itemName,
      link: itemLink,
    };
  });
  const processedVisibleNavItems = processedNavItems.slice(0, 7);
  const processedOverflowNavItems = processedNavItems.slice(7);

  return (
    <header
      className='w-full fixed left-0 right-0 z-40 transition-all border-b border-t border-almostblack dark:border-white duration-300 bg-background'
      style={{ top: '44px' }}
    >
      <div className='w-full flex flex-1 justify-between'>
        <div className='flex items-center ml-4 w-full'>
          <Link href='/' prefetch={false} className='flex items-center'>
            <Logo className='w-auto h-5 text-foreground' />
          </Link>

          <nav className='hidden md:block ml-auto'>
            <ul className='flex items-center uppercase pr-0 border-r border-black '>
              {processedVisibleNavItems.map(item => (
                <li key={item.name || item.link || 'profile-link'}>
                  <Link
                    href={item.link || '/'}
                    className='relative z-50 flex font-mono text-m8 items-center h-10 hover:text-almostblack/20 text-almostblack dark:text-white transition-colors px-4 dark:hover:text-white/20'
                  >
                    {'showAsAvatar' in item && item.showAsAvatar && user ? (
                      <div className='flex items-center gap-2'>
                        <Avatar className='h-6 w-6 border border-almostblack dark:border-white'>
                          <AvatarImage
                            src={
                              userData?.metadata?.avatar?.imgix_url
                                ? `${userData.metadata.avatar.imgix_url}?w=48&h=48&fit=crop&auto=format,compress`
                                : user.image
                            }
                            alt='Profile'
                          />
                          <AvatarFallback>
                            <User className='h-4 w-4' />
                          </AvatarFallback>
                        </Avatar>
                        <span className='sr-only'>Profile</span>
                      </div>
                    ) : (
                      item.name
                    )}
                  </Link>
                </li>
              ))}
              {processedOverflowNavItems.length > 0 && (
                <li>
                  <Sheet>
                    <SheetTrigger asChild>
                      <Button
                        variant='ghost'
                        className='flex flex-row px-2 text-almostblack dark:text-white hover:text-white transition-colors dark:hover:bg-white dark:hover:text-almostblack'
                      >
                        <Menu className='size-2' />
                        <span className='sr-only'>More menu items</span>
                      </Button>
                    </SheetTrigger>
                    <SheetContent side='right' className='w-[300px] sm:w-[400px]'>
                      <SheetHeader>
                        <SheetTitle className='text-left'>More</SheetTitle>
                      </SheetHeader>
                      <nav className='mt-2'>
                        <ul className='space-y-4'>
                          {processedOverflowNavItems.map(item => (
                            <li key={item.name || item.link || 'overflow-profile-link'}>
                              <Link
                                href={item.link || '/'}
                                className='block py-1 text-lg hover:bg-almostblack dark:hover:bg-white text-almostblack dark:text-white hover:text-white transition-colors px-4 font-mono uppercase'
                              >
                                {item.name}
                              </Link>
                            </li>
                          ))}
                        </ul>
                      </nav>
                    </SheetContent>
                  </Sheet>
                </li>
              )}
            </ul>
          </nav>
        </div>

        <div className='flex items-center shrink-0'>
          {/* The nav fills md widths; icons join from lg up and live in the menu below that. */}
          <SocialIcons
            links={socialLinks}
            className='hidden lg:flex h-10 px-4 border-r border-almostblack dark:border-white'
          />
          <div className='hidden md:block'>
            <SearchButton />
          </div>

          <Sheet open={isOpen} onOpenChange={setIsOpen}>
            <div className='md:hidden flex items-center'>
              <div className='border-r border-l border-almostblack'>
                <SearchButton />
              </div>
              <SheetTrigger asChild>
                <Button
                  className={clsx(
                    'h-10 w-10 p-0 transition-colors text-almostblack hover:text-white dark:hover:text-black',
                    isOpen
                      ? 'bg-almostblack text-white dark:bg-white dark:text-black'
                      : 'bg-white text-almostblack dark:bg-black dark:text-white'
                  )}
                >
                  {isOpen ? <X className='size-3' /> : <Menu className='size-3' />}
                  <span className='sr-only'>{isOpen ? 'Close menu' : 'Open menu'}</span>
                </Button>
              </SheetTrigger>
            </div>
            <SheetContent
              side='right'
              className='top-[88px] w-auto min-w-[25vw] h-auto max-h-fit overflow-auto'
            >
              <nav>
                <ul className='flex flex-col gap-0'>
                  {processedNavItems.map(item => (
                    <li key={item.name || item.link || 'mobile-profile-link'}>
                      <Link
                        href={item.link || '/'}
                        className='block text-m8 py-2.5 px-2 border-b border-almostblack text-almostblack dark:text-white hover:text-white hover:bg-almostblack dark:hover:text-white transition-colors font-mono uppercase'
                        onClick={() => setIsOpen(false)}
                      >
                        {'showAsAvatar' in item && item.showAsAvatar && user ? (
                          <div className='flex items-center gap-3'>
                            <Avatar className='h-6 w-6 border border-almostblack dark:border-white'>
                              <AvatarImage
                                src={
                                  userData?.metadata?.avatar?.imgix_url
                                    ? `${userData.metadata.avatar.imgix_url}?w=48&h=48&fit=crop&auto=format,compress`
                                    : user.image
                                }
                                alt='Profile'
                              />
                              <AvatarFallback>
                                <User className='h-3 w-3' />
                              </AvatarFallback>
                            </Avatar>
                            <span>Profile</span>
                          </div>
                        ) : (
                          item.name
                        )}
                      </Link>
                    </li>
                  ))}
                  <li>
                    <DiscordButton inMenu />
                  </li>
                </ul>
              </nav>
              <SocialIcons
                links={socialLinks.filter(link => link.label !== 'Discord')}
                className='px-2 py-3'
              />
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}
