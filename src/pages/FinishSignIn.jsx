/**
 * FinishSignIn.jsx — the page the emailed sign-in link opens.
 *
 * The whole point of this page is that the reader never sees a form. They
 * click the link in their inbox, land here, and by the time they have read
 * "Signing you in…" they are on the dashboard with their own name at the top.
 *
 * On another device than the one that asked for the link, the address it was
 * sent to is not known, so there it is asked for first.
 *
 * What happens here, in order:
 *   1. Firebase checks the one-time code in the address bar.
 *   2. It hands us an ID token; our API turns that into our own session.
 *   3. The address bar is cleaned (the code works only once) and we go
 *      straight to /dashboard.
 *
 * If anything goes wrong — an expired link, a link already used, the address
 * missing — this page says so plainly and offers the way back.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { MailCheck, MailX } from 'lucide-react';
import { useAuth } from '../components/useAuth';
import { navigate } from '../router';
import {
  cleanUrl,
  completeEmailLink,
  friendly,
  isEmailLink,
  rememberedEmail,
  takeNextPath,
} from '../auth/emailLink';
import './finish-sign-in.css';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function FinishSignIn() {
  const { signInWithFirebase } = useAuth();
  const [problem, setProblem] = useState('');
  const [greeting, setGreeting] = useState('');
  const [asking, setAsking] = useState(() => isEmailLink() && !rememberedEmail());
  const [askError, setAskError] = useState('');
  const started = useRef(false); // React runs effects twice in development

  const finish = useCallback(async (address) => {
    try {
      const credential = await completeEmailLink(address);
      cleanUrl(); // the code is spent; a reload must not try it again
      const idToken = await credential.user.getIdToken();
      const account = await signInWithFirebase(idToken);
      setGreeting(account.name?.trim().split(/\s+/)[0] || 'there');
      // Usually the dashboard; /set-password when they came here from
      // "Forgot password?".
      navigate(takeNextPath());
    } catch (error) {
      if (error?.code === 'auth/invalid-email') { // another address than the link was sent to; the code still counts
        setAskError('The link was sent to another address.');
        setAsking(true);
        return;
      }
      cleanUrl();
      setProblem(friendly(error));
    }
  }, [signInWithFirebase]);

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    if (!isEmailLink()) {
      // Somebody typed this address by hand, or the link has already been
      // swallowed by an earlier visit. Nothing to finish.
      navigate('/login');
      return;
    }

    const address = rememberedEmail();
    // oxlint-disable-next-line react/set-state-in-effect -- it sets nothing before Firebase has answered
    if (address) finish(address);
  }, [finish]);

  const answer = (event) => {
    event.preventDefault();
    const address = new FormData(event.currentTarget).get('email').trim();
    if (!EMAIL_PATTERN.test(address)) setAskError('That does not look like an email address.');
    else {
      setAsking(false);
      finish(address);
    }
  };

  if (problem) {
    return (
      <div className="finish-signin" role="alert">
        <MailX size={30} strokeWidth={1.6} aria-hidden="true" />
        <h1>That link did not work</h1>
        <p>{problem}</p>
        <button type="button" onClick={() => navigate('/login')}>
          Back to sign in
        </button>
      </div>
    );
  }

  if (asking) {
    return (
      <form className="finish-signin" onSubmit={answer} noValidate>
        <MailCheck size={30} strokeWidth={1.6} aria-hidden="true" />
        <h1>Confirm your email address</h1>
        <p id="finish-signin-hint">Enter the address the link was sent to.</p>
        <input
          type="email"
          name="email"
          autoComplete="email"
          placeholder="you@somewhere.com"
          aria-label="Email address"
          aria-describedby="finish-signin-hint"
          aria-invalid={Boolean(askError)}
          autoFocus
        />
        {askError && <p className="finish-signin-error" role="alert">{askError}</p>}
        <button type="submit">Sign in</button>
      </form>
    );
  }

  return (
    <div className="finish-signin" role="status">
      {greeting ? (
        <>
          <MailCheck size={30} strokeWidth={1.6} aria-hidden="true" />
          <h1>Welcome, {greeting}</h1>
          <p>Opening your workspace…</p>
        </>
      ) : (
        <>
          <span className="finish-signin-spinner" aria-hidden="true" />
          <h1>Signing you in…</h1>
          <p>One moment — checking the link from your email.</p>
        </>
      )}
    </div>
  );
}
