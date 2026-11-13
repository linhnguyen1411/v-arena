import React, { createContext, useContext, useEffect, useState } from 'react';
import { User, onAuthStateChanged, signInWithPopup, signOut as fbSignOut } from 'firebase/auth';
import { auth, googleAuthProvider } from '../lib/firebase.ts';
import { api } from '../services/api.ts';

interface ClubAdminSession {
  token: string;
  username: string;
}

interface AuthContextType {
  user: User | null;
  idToken: string | null;
  loading: boolean;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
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
  user: null,
  idToken: null,
  loading: true,
  signInWithGoogle: async () => {},
  signOut: async () => {},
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
  const [user, setUser] = useState<User | null>(null);
  const [idToken, setIdToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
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

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      if (currentUser) {
        try {
          const token = await currentUser.getIdToken();
          setIdToken(token);
          await api.syncAuthUser({
            uid: currentUser.uid,
            email: currentUser.email || '',
            displayName: currentUser.displayName || undefined,
          }, token);
        } catch (err) {
          console.error('Error getting ID token:', err);
        }
      } else {
        setIdToken(null);
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, []);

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
    return idToken || undefined;
  };

  const isAdminOfClub = (clubId?: number): boolean => {
    if (clubId && clubSessions[clubId]?.token) {
      return true;
    }
    return !!user;
  };

  const hasViewAccessToClub = (clubId?: number): boolean => {
    if (!clubId) return false;
    if (isAdminOfClub(clubId)) return true;
    return Boolean(clubViewSessions[clubId]);
  };

  const signInWithGoogle = async () => {
    try {
      const result = await signInWithPopup(auth, googleAuthProvider);
      const token = await result.user.getIdToken();
      setIdToken(token);
    } catch (error: any) {
      console.error('Google Sign-In failed:', error);
      throw error;
    }
  };

  const signOut = async () => {
    try {
      await fbSignOut(auth);
      setUser(null);
      setIdToken(null);
    } catch (error) {
      console.error('Sign out failed:', error);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        idToken,
        loading,
        signInWithGoogle,
        signOut,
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
