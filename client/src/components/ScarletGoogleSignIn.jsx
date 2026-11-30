import { useEffect, useRef, useState } from 'react';

export default function ScarletGoogleSignIn({ onSuccess }) {
  const container = useRef(null);
  const callbackRef = useRef(null);
  const [error, setError] = useState('');
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;

  callbackRef.current = async ({ credential }) => {
    setError('');
    try {
      const response = await fetch('/api/auth/google', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Sign-in failed');
      onSuccess?.(data.user);
    } catch (err) { setError(err.message); }
  };

  useEffect(() => {
    if (!clientId) { setError('Google sign-in is not configured'); return; }
    let cancelled = false;
    const setup = () => {
      if (cancelled || !container.current || !window.google?.accounts?.id) return;
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: (response) => callbackRef.current?.(response),
      });
      window.google.accounts.id.renderButton(container.current, {
        theme: 'outline', size: 'large', text: 'signin_with', width: 280,
      });
    };
    const scriptId = 'google-identity-services';
    let script = document.getElementById(scriptId);
    if (!script) {
      script = document.createElement('script');
      script.id = scriptId;
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }
    if (window.google?.accounts?.id) setup();
    else script.addEventListener('load', setup);
    return () => { cancelled = true; script?.removeEventListener('load', setup); };
  }, [clientId]);

  return <div><div ref={container} />{error && <p role="alert" className="error">{error}</p>}</div>;
}
