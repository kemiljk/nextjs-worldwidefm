'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { logoutUser } from './actions';
import { SCHEDULE_NOTIFICATIONS_CHANGED_EVENT } from '@/lib/schedule-reminders';

type User = {
  id: string;
  name: string;
  email: string;
  image?: string;
} | null;

type AuthContextType = {
  user: User;
  login: (userData: User) => void;
  logout: () => void;
  isLoading: boolean;
};

const AuthContext = createContext<AuthContextType>({
  user: null,
  login: () => {},
  logout: () => {},
  isLoading: true,
});

async function fetchMemberSession(): Promise<User> {
  const response = await fetch('/api/member/session', {
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new Error(`Session refresh failed (${response.status})`);
  }
  const body = (await response.json()) as { user?: User };
  return body.user ?? null;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    // Set a timeout to prevent infinite loading state
    const timeoutId = setTimeout(() => {
      setIsLoading(false);
    }, 5000);

    fetchMemberSession()
      .then(userData => {
        if (userData) {
          setUser(userData);
        }
      })
      .catch(error => {
        console.error('Error fetching user data:', error);
      })
      .finally(() => {
        clearTimeout(timeoutId);
        setIsLoading(false);
      });

    return () => clearTimeout(timeoutId);
  }, []);

  const login = (userData: User) => {
    setUser(userData);
    window.dispatchEvent(new Event(SCHEDULE_NOTIFICATIONS_CHANGED_EVENT));
  };

  const logout = async () => {
    try {
      await logoutUser();
      setUser(null);
      window.dispatchEvent(new Event(SCHEDULE_NOTIFICATIONS_CHANGED_EVENT));
    } catch (error) {
      console.error('Error logging out:', error);
    }
  };

  return (
    <AuthContext.Provider value={{ user, login, logout, isLoading }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
