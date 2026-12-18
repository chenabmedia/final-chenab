import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import type { AdminRole } from '../types/media';
import { isPrimaryOwnerUid } from './adminRbac';
import { auth, firebaseConfigError, googleProvider } from './firebase';
import { BOOTSTRAPPED_ADMIN_EMAIL, fetchOwnAdminRecord } from './firestoreClient';

interface FirebaseAuthContextValue {
  user: User | null;
  authReady: boolean;
  isAuthorizedAdmin: boolean;
  adminRole: AdminRole | null;
  authError: string | null;
  signingIn: boolean;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
}

const FirebaseAuthContext = createContext<FirebaseAuthContextValue>({
  user: null,
  authReady: false,
  isAuthorizedAdmin: false,
  adminRole: null,
  authError: null,
  signingIn: false,
  signInWithGoogle: async () => {},
  signOutUser: async () => {},
  getIdToken: async () => null,
});

export function FirebaseAuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAuthorizedAdmin, setIsAuthorizedAdmin] = useState(false);
  const [adminRole, setAdminRole] = useState<AdminRole | null>(null);
  const [authError, setAuthError] = useState<string | null>(firebaseConfigError);
  const [signingIn, setSigningIn] = useState(false);

  useEffect(() => {
    if (firebaseConfigError || !auth) {
      setAuthError(firebaseConfigError ?? 'Firebase client configuration is missing.');
      setIsAuthorizedAdmin(false);
      setAdminRole(null);
      setAuthReady(true);
      return;
    }

    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthError(null);

      if (!nextUser) {
        setIsAuthorizedAdmin(false);
        setAdminRole(null);
        setAuthReady(true);
        return;
      }

      const email = (nextUser.email ?? '').trim().toLowerCase();
      const verified = nextUser.emailVerified === true;
      const isBootstrapped =
        verified && email === BOOTSTRAPPED_ADMIN_EMAIL && isPrimaryOwnerUid(nextUser.uid);

      try {
        const record = await fetchOwnAdminRecord(nextUser.uid);
        if (record && record.active && verified) {
          setIsAuthorizedAdmin(true);
          setAdminRole(isBootstrapped ? 'super_admin' : record.role);
        } else if (isBootstrapped) {
          setIsAuthorizedAdmin(true);
          setAdminRole('super_admin');
        } else {
          setIsAuthorizedAdmin(false);
          setAdminRole(null);
        }
      } catch {
        if (isBootstrapped) {
          setIsAuthorizedAdmin(true);
          setAdminRole('super_admin');
        } else {
          setIsAuthorizedAdmin(false);
          setAdminRole(null);
        }
      } finally {
        setAuthReady(true);
      }
    });

    return () => unsubscribe();
  }, []);

  const signInWithGoogle = useCallback(async () => {
    if (firebaseConfigError || !auth || !googleProvider) {
      setAuthError(firebaseConfigError ?? 'Firebase client configuration is missing.');
      return;
    }
    setAuthError(null);
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to complete Google sign-in.';
      setAuthError(message);
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setAuthError(null);
    if (!auth) return;
    await signOut(auth);
  }, []);

  const getIdToken = useCallback(
    async (forceRefresh = false): Promise<string | null> => {
      if (!auth?.currentUser) return null;
      return auth.currentUser.getIdToken(forceRefresh);
    },
    []
  );

  const value = useMemo(
    () => ({
      user,
      authReady,
      isAuthorizedAdmin,
      adminRole,
      authError,
      signingIn,
      signInWithGoogle,
      signOutUser,
      getIdToken,
    }),
    [
      user,
      authReady,
      isAuthorizedAdmin,
      adminRole,
      authError,
      signingIn,
      signInWithGoogle,
      signOutUser,
      getIdToken,
    ]
  );

  return <FirebaseAuthContext.Provider value={value}>{children}</FirebaseAuthContext.Provider>;
}

export function useFirebaseAuth() {
  return useContext(FirebaseAuthContext);
}
