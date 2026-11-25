import React, { createContext, useContext, useState } from 'react';

interface ClubAdminSession {
  token: string;
  username: string;
}

interface SuperAdminSession {
  token: string;
  username: string;
}

interface AuthContextType {
  clubSessions: Record<number, ClubAdminSession>;
  setClubAdminSession: (clubId: number, username: string, token: string) => void;
  clearClubAdminSession: (clubId: number) => void;
  getAuthTokenForClub: (clubId?: number) => string | undefined;
  isAdminOfClub: (clubId?: number) => boolean;
  clubViewSessions: Record<number, string>;
  setClubViewSession: (clubId: number, token: string) => void;
  clearClubViewSession: (clubId: number) => void;
  hasViewAccessToClub: (clubId?: number) => boolean;
  superSession: SuperAdminSession | null;
  setSuperSession: (username: string, token: string) => void;
  clearSuperSession: () => void;
}

const STORAGE_KEY = 'vbadminton_club_admin_sessions';
const VIEW_STORAGE_KEY = 'vbadminton_club_view_sessions';
const SUPER_STORAGE_KEY = 'vbadminton_super_admin';

const AuthContext = createContext<AuthContextType>({
  clubSessions: {},
  setClubAdminSession: () => {},
  clearClubAdminSession: () => {},
  getAuthTokenForClub: () => undefined,
  isAdminOfClub: () => false,
  clubViewSessions: {},
  setClubViewSession: () => {},
  clearClubViewSession: () => {},
  hasViewAccessToClub: () => false,
  superSession: null,
  setSuperSession: () => {},
  clearSuperSession: () => {},
});

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [clubSessions, setClubSessions] = useState<Record<number, ClubAdminSession>>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });
  const [clubViewSessions, setClubViewSessions] = useState<Record<number, string>>(() => {
    try {
      const saved = localStorage.getItem(VIEW_STORAGE_KEY);
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });
  const [superSession, setSuperSessionState] = useState<SuperAdminSession | null>(() => {
    try {
      const saved = localStorage.getItem(SUPER_STORAGE_KEY);
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const setSuperSession = (username: string, token: string) => {
    const next = { username, token };
    setSuperSessionState(next);
    try {
      localStorage.setItem(SUPER_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage error
    }
  };

  const clearSuperSession = () => {
    setSuperSessionState(null);
    try {
      localStorage.removeItem(SUPER_STORAGE_KEY);
    } catch {
      // Ignore storage error
    }
  };

  const setClubAdminSession = (clubId: number, username: string, token: string) => {
    setClubSessions((current) => {
      const next = { ...current, [clubId]: { username, token } };
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage error
      }
      return next;
    });
  };

  const clearClubAdminSession = (clubId: number) => {
    setClubSessions((current) => {
      const next = { ...current };
      delete next[clubId];
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage error
      }
      return next;
    });
  };

  const setClubViewSession = (clubId: number, token: string) => {
    setClubViewSessions((current) => {
      const next = { ...current, [clubId]: token };
      try {
        localStorage.setItem(VIEW_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage error
      }
      return next;
    });
  };

  const clearClubViewSession = (clubId: number) => {
    setClubViewSessions((current) => {
      const next = { ...current };
      delete next[clubId];
      try {
        localStorage.setItem(VIEW_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage error
      }
      return next;
    });
  };

  const getAuthTokenForClub = (clubId?: number): string | undefined => {
    if (clubId && clubSessions[clubId]?.token) {
      return clubSessions[clubId].token;
    }
    return undefined;
  };

  const isAdminOfClub = (clubId?: number): boolean => {
    return Boolean(clubId && clubSessions[clubId]?.token);
  };

  const hasViewAccessToClub = (clubId?: number): boolean => {
    if (!clubId) return false;
    if (isAdminOfClub(clubId)) return true;
    return Boolean(clubViewSessions[clubId]);
  };

  return (
    <AuthContext.Provider
      value={{
        clubSessions,
        setClubAdminSession,
        clearClubAdminSession,
        getAuthTokenForClub,
        isAdminOfClub,
        clubViewSessions,
        setClubViewSession,
        clearClubViewSession,
        hasViewAccessToClub,
        superSession,
        setSuperSession,
        clearSuperSession,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
