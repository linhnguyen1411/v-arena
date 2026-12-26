import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { Club } from '../types/index.ts';
import { api } from '../services/api.ts';

interface ClubContextType {
  clubs: Club[];
  activeClub: Club | null;
  notFoundSlug: string | null;
  loading: boolean;
  setActiveClub: (club: Club, updateUrl?: boolean) => void;
  goHome: () => void;
  refreshClubs: () => Promise<void>;
}

const ClubContext = createContext<ClubContextType>({
  clubs: [],
  activeClub: null,
  notFoundSlug: null,
  loading: true,
  setActiveClub: () => {},
  goHome: () => {},
  refreshClubs: async () => {},
});

const RESERVED_PATHS = new Set(['super-admin', 'live', 'referee']);

function getSlugFromPath(): string {
  const path = window.location.pathname.replace(/^\/+|\/+$/g, '');
  if (!path) return '';
  const segment = path.split('/')[0].toLowerCase();
  if (RESERVED_PATHS.has(segment)) return '';
  return segment;
}

function notifyPathChange() {
  window.dispatchEvent(new Event('varena:pathchange'));
}

export const ClubProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [clubs, setClubs] = useState<Club[]>([]);
  const clubsRef = useRef<Club[]>([]);
  const [activeClub, setActiveClubState] = useState<Club | null>(null);
  const [notFoundSlug, setNotFoundSlug] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const setActiveClub = useCallback((club: Club, updateUrl = true) => {
    const existing = clubsRef.current.some(c => c.id === club.id);
    const nextClubs = existing
      ? clubsRef.current.map(c => (c.id === club.id ? club : c))
      : [...clubsRef.current, club];
    clubsRef.current = nextClubs;
    setClubs(nextClubs);
    setNotFoundSlug(null);
    setActiveClubState(club);
    if (updateUrl && club.slug) {
      const targetPath = `/${club.slug}`;
      if (window.location.pathname !== targetPath) {
        window.history.pushState(null, '', targetPath);
        notifyPathChange();
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const goHome = useCallback(() => {
    setNotFoundSlug(null);
    setActiveClubState(null);
    if (window.location.pathname !== '/') {
      window.history.pushState(null, '', '/');
      notifyPathChange();
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const refreshClubs = useCallback(async () => {
    try {
      // Only block the UI with the loading screen on the initial load; later refreshes
      // must not unmount the current view (it would wipe transient save notices).
      if (clubsRef.current.length === 0) setLoading(true);
      const data = await api.getClubs();
      clubsRef.current = data;
      setClubs(data);

      const urlSlug = getSlugFromPath();
      if (!urlSlug) {
        setNotFoundSlug(null);
        setActiveClubState(null);
        return;
      }

      const slugMatch = data.find(c => c.slug.toLowerCase() === urlSlug);
      if (slugMatch) {
        setNotFoundSlug(null);
        setActiveClubState(slugMatch);
      } else {
        setActiveClubState(null);
        setNotFoundSlug(urlSlug);
      }
    } catch (err) {
      console.error('Failed to load clubs:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshClubs();
  }, [refreshClubs]);

  useEffect(() => {
    const syncClubFromPath = () => {
      const urlSlug = getSlugFromPath();
      if (!urlSlug) {
        setNotFoundSlug(null);
        setActiveClubState(null);
        return;
      }
      const currentClubs = clubsRef.current;
      if (currentClubs.length > 0) {
        const matched = currentClubs.find(c => c.slug.toLowerCase() === urlSlug);
        if (matched) {
          setNotFoundSlug(null);
          setActiveClubState(matched);
        } else {
          setActiveClubState(null);
          setNotFoundSlug(urlSlug);
        }
      }
    };
    window.addEventListener('popstate', syncClubFromPath);
    window.addEventListener('varena:pathchange', syncClubFromPath);
    return () => {
      window.removeEventListener('popstate', syncClubFromPath);
      window.removeEventListener('varena:pathchange', syncClubFromPath);
    };
  }, []);

  return (
    <ClubContext.Provider
      value={{
        clubs,
        activeClub,
        notFoundSlug,
        loading,
        setActiveClub,
        goHome,
        refreshClubs,
      }}
    >
      {children}
    </ClubContext.Provider>
  );
};

export const useClub = () => useContext(ClubContext);
