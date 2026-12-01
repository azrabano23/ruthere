import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';

// Public OAuth client ID (the server checks tokens against the same one). VITE_GOOGLE_CLIENT_ID overrides it;
// set it to an empty string to hide the button.
export const DEFAULT_GOOGLE_CLIENT_ID = '718223446726-r0sagrntjgg2757ap3d72nc994lk1267.apps.googleusercontent.com';

export default function ScarletGoogleSignIn({ onSuccess }) {
  const container = useRef(null);
  const callbackRef = useRef(null);
  const [error, setError] = useState('');
  const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? DEFAULT_GOOGLE_CLIENT_ID;

  callbackRef.current = async ({ credential }) => {
    setError('');
    try {
      onSuccess?.(await api.googleSignIn(credential));
    } catch (err) { setError(err.message); }
  };

  useEffect(() => {
    if (!clientId) return;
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

  if (!clientId) return null;

  return <div><div ref={container} data-testid="google-signin" />{error && <p role="alert" className="error">{error}</p>}</div>;
}
