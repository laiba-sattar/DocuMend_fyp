/**
 * useAuth.js — who is signed in, for a page or a component. AuthContext.jsx
 * finds that out and provides it.
 *
 *   const { user, status, signUp, signIn, signOut } = useAuth();
 */
import { createContext, useContext } from 'react';

const AuthContext = createContext(null);

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>.');
  return value;
}

/** Is this plan at least `minimum`? `useFeature('PREMIUM')` in a page. */
const TIER_ORDER = { BASIC: 0, PREMIUM: 1, ENTERPRISE: 2 };
export function useFeature(minimum) {
  const { tier } = useAuth();
  return (TIER_ORDER[tier] ?? 0) >= (TIER_ORDER[minimum] ?? 0);
}

export default AuthContext;
