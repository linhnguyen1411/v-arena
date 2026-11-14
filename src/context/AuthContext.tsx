import React, { createContext, useContext, useState } from 'react';

interface ClubAdminSession {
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
}

const STORAGE_KEY = 'vbadminton_club_admin_sessions';
const VIEW_STORAGE_KEY = 'vbadminton_club_view_sessions';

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

  const persistSessions = (next: Record<number, ClubAdminSession>) => {
    setClubSessions(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage error
    }
  };

  const persistViewSessions = (next: Record<number, string>) => {
    setClubViewSessions(next);
    try {
      localStorage.setItem(VIEW_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage error
    }
  };

  const setClubAdminSession = (clubId: number, username: string, token: string) => {
    const next = { ...clubSessions, [clubId]: { username, token } };
    persistSessions(next);
  };

  const clearClubAdminSession = (clubId: number) => {
    const next = { ...clubSessions };
    delete next[clubId];
    persistSessions(next);
  };

  const setClubViewSession = (clubId: number, token: string) => {
    const next = { ...clubViewSessions, [clubId]: token };
    persistViewSessions(next);
  };

  const clearClubViewSession = (clubId: number) => {
    const next = { ...clubViewSessions };
    delete next[clubId];
    persistViewSessions(next);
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
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
