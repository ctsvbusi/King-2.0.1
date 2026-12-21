import { useCallback, useEffect, useState } from 'react';

export interface NetworkStatus {
  isOnline: boolean;
  checking: boolean;
  checkConnection: () => Promise<boolean>;
}

/**
 * Tracks browser connectivity and invokes an optional safe resync handler when
 * connectivity returns after being offline.
 */
export function useNetworkStatus(onReconnect?: () => void): NetworkStatus {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      onReconnect?.();
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [onReconnect]);

  const checkConnection = useCallback(async (): Promise<boolean> => {
    setChecking(true);
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 5000);
      const res = await fetch('/api/auth/status', {
        method: 'GET',
        cache: 'no-store',
        signal: controller.signal,
      });
      window.clearTimeout(timer);
      const ok = res.ok;
      setIsOnline(ok);
      if (ok) onReconnect?.();
      return ok;
    } catch {
      setIsOnline(typeof navigator !== 'undefined' ? navigator.onLine : false);
      return false;
    } finally {
      setChecking(false);
    }
  }, [onReconnect]);

  return { isOnline, checking, checkConnection };
}
