import { useCallback, useEffect, useState } from 'react';
import { fetchSecurityChallenge } from '../utils/buildApi';

/**
 * Fetches a signed HMAC form challenge token from the server to detect
 * replayed or impossibly fast automated submissions without external captchas.
 */
export function useFormSecurityChallenge(active = true) {
  const [honeypotValue, setHoneypotValue] = useState('');
  const [challengeToken, setChallengeToken] = useState<string | null>(null);

  const refreshChallenge = useCallback(async () => {
    const token = await fetchSecurityChallenge();
    setChallengeToken(token);
  }, []);

  useEffect(() => {
    if (!active) return;
    void refreshChallenge();
  }, [active, refreshChallenge]);

  return {
    honeypotValue,
    setHoneypotValue,
    challengeToken,
    refreshChallenge,
  };
}

interface SecurityHoneypotProps {
  value: string;
  onChange: (next: string) => void;
  fieldName?: string;
}

/**
 * Invisible, screen-reader hidden honeypot field that avoids breaking
 * accessibility or browser password managers.
 * A single filled value NEVER causes a permanent ban — the server scores
 * it alongside timing, replay, and rate signals.
 */
export function SecurityHoneypot({
  value,
  onChange,
  fieldName = 'website_url_hp',
}: SecurityHoneypotProps) {
  return (
    <div
      aria-hidden="true"
      className="sr-only pointer-events-none select-none overflow-hidden h-0 w-0 opacity-0"
    >
      <label htmlFor={`hp-${fieldName}`}>Laisser ce champ vide</label>
      <input
        id={`hp-${fieldName}`}
        name={fieldName}
        type="text"
        tabIndex={-1}
        autoComplete="off"
        data-lpignore="true"
        data-1p-ignore="true"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
