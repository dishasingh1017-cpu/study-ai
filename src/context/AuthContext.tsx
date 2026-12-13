import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  getRedirectResult,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile as firebaseUpdateAuthProfile,
  type User as FirebaseUser,
} from 'firebase/auth';
import { useTranslation } from 'react-i18next';
import { auth, googleProvider } from '../services/firebase';
import {
  createUserProfileDoc,
  getUserProfileDoc,
  updateUserProfileDoc,
} from '../services/firestoreService';
import type { ThemeMode, UserProfile } from '../types';
import { getTodayIST } from '../utils/time';

interface AuthContextValue {
  user: UserProfile | null;
  firebaseUser: FirebaseUser | null;
  needsEmailVerification: boolean;
  profileError: string | null;
  loading: boolean;
  loginWithGoogle: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  signupWithEmail: (name: string, email: string, password: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshVerificationStatus: () => Promise<boolean>;
  retryProfileLoad: () => Promise<void>;
  logout: () => Promise<void>;
  updateProfile: (patch: Partial<UserProfile>) => Promise<UserProfile>;
  toggleTheme: () => Promise<void>;
}

function mapFirebaseAuthError(err: unknown): Error {
  const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: string }).code) : '';
  console.error('[Auth] Firebase authentication error:', err);

  switch (code) {
    case 'auth/operation-not-allowed':
      return new Error('This sign-in method is not enabled yet.');
    case 'auth/unauthorized-domain':
      return new Error('This website address is not authorized in Firebase yet.');
    case 'auth/popup-closed-by-user':
      return new Error('Sign-in popup was closed before completing login. Please try again.');
    case 'auth/cancelled-popup-request':
      return new Error('Sign-in request was superseded. Please try again.');
    case 'auth/popup-blocked':
      return new Error('Pop-up was blocked by your browser. Redirecting to Google Sign-In...');
    case 'auth/account-exists-with-different-credential':
      return new Error(
        'An account already exists with this email using a different sign-in method. Please sign in with your original method.',
      );
    case 'auth/user-disabled':
      return new Error('This account has been disabled. Please contact support.');
    case 'auth/web-storage-unsupported':
      return new Error('Browser storage/cookies are blocked. Please enable cookies and try again.');
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return new Error('Incorrect email or password. Please check your details and try again.');
    case 'auth/invalid-email':
    case 'auth/missing-email':
      return new Error('Please enter a valid email address.');
    case 'auth/email-already-in-use':
      return new Error('An account with this email already exists. Try signing in instead.');
    case 'auth/weak-password':
      return new Error('Password is too weak. Please use at least 6 characters.');
    case 'auth/network-request-failed':
      return new Error('Network connection failed. Please check your internet and try again.');
    case 'auth/too-many-requests':
      return new Error('Too many attempts right now. Please wait a moment and try again.');
    default:
      return new Error('Authentication could not be completed. Please try again.');
  }
}

const AuthContext = createContext<AuthContextValue | null>(null);

function applyThemeToDom(theme: ThemeMode) {
  const root = document.documentElement;
  if (theme === 'dark') {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [needsEmailVerification, setNeedsEmailVerification] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const { i18n } = useTranslation();
  const inFlightProfileLoads = useRef<Map<string, Promise<UserProfile | null>>>(new Map());

  const syncUserPreferences = useCallback(
    (profile: UserProfile | null) => {
      if (!profile) return;
      applyThemeToDom(profile.theme);
      const targetLang = profile.language === 'hinglish' ? 'hinglish' : 'en';
      if (i18n.language !== targetLang) {
        void i18n.changeLanguage(targetLang);
      }
    },
    [i18n],
  );

  const loadOrInitializeProfile = useCallback(
    async (fbUser: FirebaseUser): Promise<UserProfile | null> => {
      if (!fbUser.emailVerified) {
        setNeedsEmailVerification(true);
        setUser(null);
        setProfileError(null);
        return null;
      }

      const existingInFlight = inFlightProfileLoads.current.get(fbUser.uid);
      if (existingInFlight) {
        return existingInFlight;
      }

      const task = (async () => {
        setNeedsEmailVerification(false);
        setProfileError(null);
        let profile = await getUserProfileDoc(fbUser.uid);
        if (!profile) {
          profile = await createUserProfileDoc({
            uid: fbUser.uid,
            name: fbUser.displayName || fbUser.email?.split('@')[0] || 'Student',
            email: fbUser.email || `${fbUser.uid}@studypilot.local`,
          });
        } else {
          // Update IST streak on daily return
          const todayIST = getTodayIST();
          if (profile.lastActiveDateIST !== todayIST) {
            const yestIst = new Date(Date.now() - 86_400_000 + 330 * 60_000)
              .toISOString()
              .slice(0, 10);
            const nextStreak =
              profile.lastActiveDateIST === yestIst ? (profile.streakDays || 0) + 1 : 1;
            profile = await updateUserProfileDoc(fbUser.uid, {
              streakDays: nextStreak,
              lastActiveDateIST: todayIST,
            });
          }
        }
        setUser(profile);
        syncUserPreferences(profile);
        return profile;
      })()
        .catch((err) => {
          const msg =
            err instanceof Error ? err.message : 'Unable to sync your StudyPilot profile.';
          setProfileError(msg);
          throw err;
        })
        .finally(() => {
          inFlightProfileLoads.current.delete(fbUser.uid);
        });

      inFlightProfileLoads.current.set(fbUser.uid, task);
      return task;
    },
    [syncUserPreferences],
  );

  useEffect(() => {
    void getRedirectResult(auth).catch((err) => {
      const mapped = mapFirebaseAuthError(err);
      setProfileError(mapped.message);
    });

    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseUser(fbUser);
      if (!fbUser) {
        setUser(null);
        setNeedsEmailVerification(false);
        setProfileError(null);
        setLoading(false);
        return;
      }
      try {
        await loadOrInitializeProfile(fbUser);
      } catch (err) {
        console.error('[Auth] Failed loading student profile:', err);
      } finally {
        setLoading(false);
      }
    });
    return () => unsub();
  }, [loadOrInitializeProfile]);

  const loginWithGoogle = async () => {
    let credUser: FirebaseUser;
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      credUser = cred.user;
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code)
          : '';
      if (code === 'auth/popup-blocked') {
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      throw mapFirebaseAuthError(err);
    }

    try {
      await loadOrInitializeProfile(credUser);
    } catch {
      throw new Error('Signed in with Google, but failed to load your StudyPilot profile. Please retry.');
    }
  };

  const loginWithEmail = async (email: string, password: string) => {
    let credUser: FirebaseUser;
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      credUser = cred.user;
    } catch (err) {
      throw mapFirebaseAuthError(err);
    }

    try {
      await loadOrInitializeProfile(credUser);
    } catch {
      throw new Error('Signed in, but failed to load your StudyPilot profile. Please retry.');
    }
  };

  const signupWithEmail = async (name: string, email: string, password: string) => {
    let credUser: FirebaseUser;
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (name.trim()) {
        await firebaseUpdateAuthProfile(cred.user, { displayName: name.trim().slice(0, 80) });
      }
      if (!cred.user.emailVerified) {
        await sendEmailVerification(cred.user).catch(() => undefined);
      }
      credUser = cred.user;
    } catch (err) {
      throw mapFirebaseAuthError(err);
    }

    await loadOrInitializeProfile(credUser).catch(() => undefined);
  };

  const resetPassword = async (email: string) => {
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      throw new Error('Please enter your email address first.');
    }
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
    } catch (err) {
      throw mapFirebaseAuthError(err);
    }
  };

  const resendVerificationEmail = async () => {
    if (auth.currentUser && !auth.currentUser.emailVerified) {
      try {
        await sendEmailVerification(auth.currentUser);
      } catch (err) {
        throw mapFirebaseAuthError(err);
      }
    }
  };

  const refreshVerificationStatus = async (): Promise<boolean> => {
    if (!auth.currentUser) return false;
    await auth.currentUser.reload();
    const updated = auth.currentUser;
    setFirebaseUser(updated);
    if (updated.emailVerified) {
      await loadOrInitializeProfile(updated);
      return true;
    }
    return false;
  };

  const retryProfileLoad = async () => {
    if (!auth.currentUser) return;
    await loadOrInitializeProfile(auth.currentUser);
  };

  const logout = async () => {
    await signOut(auth);
    setUser(null);
    setFirebaseUser(null);
    setNeedsEmailVerification(false);
    setProfileError(null);
    applyThemeToDom('light');
  };

  const updateProfile = async (patch: Partial<UserProfile>): Promise<UserProfile> => {
    if (!user) throw new Error('Not signed in.');
    const updated = await updateUserProfileDoc(user.uid, patch);
    setUser(updated);
    syncUserPreferences(updated);
    return updated;
  };

  const toggleTheme = async () => {
    const nextTheme: ThemeMode = user?.theme === 'dark' ? 'light' : 'dark';
    applyThemeToDom(nextTheme);
    if (user) {
      await updateProfile({ theme: nextTheme });
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        firebaseUser,
        needsEmailVerification,
        profileError,
        loading,
        loginWithGoogle,
        loginWithEmail,
        signupWithEmail,
        resetPassword,
        resendVerificationEmail,
        refreshVerificationStatus,
        retryProfileLoad,
        logout,
        updateProfile,
        toggleTheme,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
