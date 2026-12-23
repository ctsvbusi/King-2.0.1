import { useCallback, useEffect, useRef, useState } from 'react';

const DISMISS_STORAGE_KEY = 'ky_pwa_install_dismissed_at';
const DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const UPDATE_CHECK_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt: () => Promise<void>;
}

export interface PWAInstallState {
  /** True when the app is currently running in standalone/installed display mode */
  isInstalled: boolean;
  /** True when the browser provided a native beforeinstallprompt event */
  canNativeInstall: boolean;
  /** True on iPhone/iPad devices */
  isIOS: boolean;
  /** True when on iOS Safari (not Chrome/Firefox/Edge on iOS) */
  isIOSSafari: boolean;
  /** True on Android devices */
  isAndroid: boolean;
  /** True when the discreet install proposal banner should be visible */
  showInstallBanner: boolean;
  /** True when the iOS step-by-step installation guide modal is open */
  iosGuideOpen: boolean;
  /** True when a newer Service Worker version is ready to activate */
  updateAvailable: boolean;
  /** True while applying a Service Worker update */
  isUpdating: boolean;
  /** Trigger native install dialog (Android/Desktop) or open iOS instructions */
  promptInstall: () => Promise<'accepted' | 'dismissed' | 'ios-guide' | 'unavailable'>;
  /** Dismiss the install banner for 7 days */
  dismissBanner: () => void;
  /** Open the iOS instructions modal manually (e.g. from profile settings) */
  openIOSGuide: () => void;
  /** Close the iOS instructions modal */
  closeIOSGuide: () => void;
  /** Activate the waiting Service Worker and safely reload once */
  applyUpdate: () => void;
  /** Dismiss the update banner for the current session */
  dismissUpdate: () => void;
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const matchStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const navigatorStandalone =
    Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
  return matchStandalone || navigatorStandalone;
}

function detectPlatform() {
  if (typeof window === 'undefined') {
    return { isIOS: false, isIOSSafari: false, isAndroid: false };
  }
  const ua = window.navigator.userAgent || '';
  const platform = window.navigator.platform || '';
  const maxTouchPoints = window.navigator.maxTouchPoints || 0;

  const isIPhoneOrIPad = /iPhone|iPad|iPod/i.test(ua);
  const isIPadOSDesktop = platform === 'MacIntel' && maxTouchPoints > 1;
  const isIOS = isIPhoneOrIPad || isIPadOSDesktop;

  const isOtherIOSBrowser = /CriOS|FxiOS|OPiOS|EdgiOS|DuckDuckGo/i.test(ua);
  const isSafariEngine = /Safari/i.test(ua);
  const isIOSSafari = isIOS && isSafariEngine && !isOtherIOSBrowser;

  const isAndroid = /Android/i.test(ua);

  return { isIOS, isIOSSafari, isAndroid };
}

function isBannerDismissedRecently(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(DISMISS_STORAGE_KEY);
    if (!raw) return false;
    const timestamp = Number(raw);
    if (!Number.isFinite(timestamp) || timestamp <= 0) return false;
    return Date.now() - timestamp < DISMISS_COOLDOWN_MS;
  } catch {
    return false;
  }
}

export function usePWAInstall(): PWAInstallState {
  const [{ isIOS, isIOSSafari, isAndroid }] = useState(detectPlatform);
  const [isInstalled, setIsInstalled] = useState<boolean>(detectStandalone);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState<boolean>(isBannerDismissedRecently);
  const [iosGuideOpen, setIosGuideOpen] = useState(false);

  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);

  const reloadingRef = useRef(false);
  const userTriggeredUpdateRef = useRef(false);
  const lastUpdateCheckRef = useRef(0);
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);

  // Track display-mode changes, beforeinstallprompt, and appinstalled
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const mql =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)')
        : null;

    const handleDisplayModeChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setIsInstalled(true);
        setDeferredPrompt(null);
        setIosGuideOpen(false);
      }
    };

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      if (detectStandalone()) return;
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      setIosGuideOpen(false);
    };

    if (mql) {
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', handleDisplayModeChange);
      } else if (typeof mql.addListener === 'function') {
        mql.addListener(handleDisplayModeChange);
      }
    }

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      if (mql) {
        if (typeof mql.removeEventListener === 'function') {
          mql.removeEventListener('change', handleDisplayModeChange);
        } else if (typeof mql.removeListener === 'function') {
          mql.removeListener(handleDisplayModeChange);
        }
      }
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  // Register Service Worker safely and listen for updates without interrupting user work
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    let cancelled = false;
    let currentRegistration: ServiceWorkerRegistration | null = null;
    let handleUpdateFound: (() => void) | null = null;

    const hadController = Boolean(navigator.serviceWorker.controller);

    const handleControllerChange = () => {
      // Only reload when replacing an existing controller after user clicked "Mettre à jour"
      if (!hadController || !userTriggeredUpdateRef.current || reloadingRef.current) return;
      reloadingRef.current = true;
      window.location.reload();
    };

    const register = async () => {
      try {
        const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        if (cancelled) return;
        currentRegistration = reg;
        registrationRef.current = reg;
        lastUpdateCheckRef.current = Date.now();

        if (reg.waiting && navigator.serviceWorker.controller) {
          setWaitingWorker(reg.waiting);
          setUpdateAvailable(true);
        }

        handleUpdateFound = () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (
              installing.state === 'installed' &&
              navigator.serviceWorker.controller &&
              !cancelled
            ) {
              setWaitingWorker(installing);
              setUpdateAvailable(true);
              setUpdateDismissed(false);
            }
          });
        };

        reg.addEventListener('updatefound', handleUpdateFound);
      } catch {
        // Silent graceful fallback if SW is blocked or unavailable
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      const reg = registrationRef.current;
      if (!reg) return;
      if (Date.now() - lastUpdateCheckRef.current < UPDATE_CHECK_INTERVAL_MS) return;
      lastUpdateCheckRef.current = Date.now();
      reg.update().catch(() => {});
    };

    if (document.readyState === 'complete') {
      void register();
    } else {
      window.addEventListener('load', register, { once: true });
    }

    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      window.removeEventListener('load', register);
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (currentRegistration && handleUpdateFound) {
        currentRegistration.removeEventListener('updatefound', handleUpdateFound);
      }
    };
  }, []);

  const dismissBanner = useCallback(() => {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, String(Date.now()));
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, []);

  const openIOSGuide = useCallback(() => {
    setIosGuideOpen(true);
  }, []);

  const closeIOSGuide = useCallback(() => {
    setIosGuideOpen(false);
  }, []);

  const promptInstall = useCallback(async () => {
    if (isInstalled) return 'unavailable' as const;

    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        setDeferredPrompt(null);
        if (choice.outcome === 'accepted') {
          setIsInstalled(true);
          return 'accepted' as const;
        }
        dismissBanner();
        return 'dismissed' as const;
      } catch {
        return 'unavailable' as const;
      }
    }

    if (isIOS) {
      setIosGuideOpen(true);
      return 'ios-guide' as const;
    }

    return 'unavailable' as const;
  }, [deferredPrompt, dismissBanner, isInstalled, isIOS]);

  const applyUpdate = useCallback(() => {
    if (!waitingWorker) return;
    userTriggeredUpdateRef.current = true;
    setIsUpdating(true);
    try {
      waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    } catch {
      userTriggeredUpdateRef.current = false;
      setIsUpdating(false);
    }
  }, [waitingWorker]);

  const dismissUpdate = useCallback(() => {
    setUpdateDismissed(true);
  }, []);

  const canNativeInstall = Boolean(deferredPrompt) && !isInstalled;
  const showInstallBanner = !isInstalled && !dismissed && (canNativeInstall || isIOS);

  return {
    isInstalled,
    canNativeInstall,
    isIOS,
    isIOSSafari,
    isAndroid,
    showInstallBanner,
    iosGuideOpen,
    updateAvailable: updateAvailable && !updateDismissed,
    isUpdating,
    promptInstall,
    dismissBanner,
    openIOSGuide,
    closeIOSGuide,
    applyUpdate,
    dismissUpdate,
  };
}
