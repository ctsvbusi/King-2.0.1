import type { DeviceSession } from '../types';

const DEVICE_ID_KEY = 'king_yvan_device_id';

interface UADataHighEntropyValues {
  model?: string;
  platform?: string;
  platformVersion?: string;
}

interface NavigatorUAData {
  mobile?: boolean;
  platform?: string;
  getHighEntropyValues?: (hints: string[]) => Promise<UADataHighEntropyValues>;
}

export function getOrCreateBrowserDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && existing.trim()) return existing;
    const generated = `dev_${Math.random().toString(36).slice(2, 10)}_${Date.now().toString(36)}`;
    localStorage.setItem(DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return 'dev_browser_current';
  }
}

function parseBrowser(ua: string): string {
  if (/Edg\//i.test(ua)) return 'Microsoft Edge';
  if (/OPR\/|Opera/i.test(ua)) return 'Opera';
  if (/Firefox\//i.test(ua)) return 'Mozilla Firefox';
  if (/SamsungBrowser\//i.test(ua)) return 'Samsung Internet';
  if (/Chrome\//i.test(ua) && !/Chromium\//i.test(ua)) return 'Google Chrome';
  if (/Chromium\//i.test(ua)) return 'Chromium';
  if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) return 'Safari';
  return 'Navigateur web';
}

function parseAndroidModel(ua: string): string | undefined {
  const match = ua.match(/Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/[^;)]*)?[;)]/i);
  const raw = match?.[1]?.trim();
  if (!raw || raw.toUpperCase() === 'K' || /^wv$/i.test(raw)) return undefined;
  return raw;
}

function parseOsAndDevice(ua: string): {
  os: string;
  deviceName: string;
  deviceType: DeviceSession['deviceType'];
} {
  if (/iPad/i.test(ua)) {
    const v = ua.match(/OS (\d+[_\d]*)/i)?.[1]?.replace(/_/g, '.');
    return {
      os: v ? `iPadOS ${v}` : 'iPadOS',
      deviceName: 'Apple iPad',
      deviceType: 'tablet',
    };
  }
  if (/iPhone/i.test(ua)) {
    const v = ua.match(/OS (\d+[_\d]*)/i)?.[1]?.replace(/_/g, '.');
    return {
      os: v ? `iOS ${v}` : 'iOS',
      deviceName: 'Apple iPhone',
      deviceType: 'mobile',
    };
  }
  if (/Android/i.test(ua)) {
    const isTablet = !/Mobile/i.test(ua);
    const v = ua.match(/Android\s+(\d+(?:\.\d+)?)/i)?.[1];
    const model = parseAndroidModel(ua);
    return {
      os: v ? `Android ${v}` : 'Android',
      deviceName: model || (isTablet ? 'Tablette Android' : 'Smartphone Android'),
      deviceType: isTablet ? 'tablet' : 'mobile',
    };
  }
  if (/Windows NT 10\.0/i.test(ua)) {
    return { os: 'Windows 10/11', deviceName: 'PC Windows', deviceType: 'desktop' };
  }
  if (/Windows NT/i.test(ua)) {
    return { os: 'Windows', deviceName: 'PC Windows', deviceType: 'desktop' };
  }
  if (/Mac OS X/i.test(ua)) {
    return { os: 'macOS', deviceName: 'Mac', deviceType: 'desktop' };
  }
  if (/CrOS/i.test(ua)) {
    return { os: 'ChromeOS', deviceName: 'Chromebook', deviceType: 'desktop' };
  }
  if (/Linux/i.test(ua)) {
    return { os: 'Linux', deviceName: 'PC Linux', deviceType: 'desktop' };
  }
  return { os: 'Système inconnu', deviceName: 'Appareil web', deviceType: 'desktop' };
}

export function detectCurrentDevice(location?: string, nowIso?: string): DeviceSession {
  const now = nowIso ?? new Date().toISOString();
  const id = getOrCreateBrowserDeviceId();
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const browser = parseBrowser(ua);
  const { os, deviceName, deviceType } = parseOsAndDevice(ua);
  const screen =
    typeof window !== 'undefined' && window.screen?.width && window.screen?.height
      ? `${window.screen.width} × ${window.screen.height}`
      : undefined;
  const language = typeof navigator !== 'undefined' ? navigator.language : undefined;
  let timezone: string | undefined;
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    timezone = undefined;
  }

  return {
    id,
    label: deviceName,
    deviceName,
    deviceType,
    os,
    browser,
    screen,
    language,
    timezone,
    location,
    userAgent: ua || 'Indisponible',
    isConnected: true,
    firstSeenAt: now,
    lastActiveAt: now,
  };
}

export async function fetchClientDeviceDetails(): Promise<{
  ip?: string;
  deviceName?: string;
  os?: string;
}> {
  let uaModel: string | undefined;
  let uaPlatform: string | undefined;
  let uaPlatformVersion: string | undefined;

  try {
    const nav = navigator as Navigator & { userAgentData?: NavigatorUAData };
    if (nav.userAgentData?.getHighEntropyValues) {
      const hints = await nav.userAgentData.getHighEntropyValues([
        'model',
        'platform',
        'platformVersion',
      ]);
      if (hints.model?.trim()) uaModel = hints.model.trim();
      if (hints.platform?.trim()) uaPlatform = hints.platform.trim();
      if (hints.platformVersion?.trim()) uaPlatformVersion = hints.platformVersion.trim();
    }
  } catch {
    // Client Hints unsupported or denied
  }

  let serverIp: string | undefined;
  let serverModel: string | undefined;
  let serverPlatform: string | undefined;

  try {
    const res = await fetch('/api/client-info', { cache: 'no-store' });
    if (res.ok) {
      const data = (await res.json()) as {
        ip?: string;
        model?: string;
        platform?: string;
      };
      if (data.ip?.trim()) serverIp = data.ip.trim();
      if (data.model?.trim()) serverModel = data.model.trim();
      if (data.platform?.trim()) serverPlatform = data.platform.trim();
    }
  } catch {
    // Network error
  }

  const rawModel = uaModel || serverModel;
  const rawPlatform = uaPlatform || serverPlatform;

  let refinedOs: string | undefined;
  if (rawPlatform) {
    if (/windows/i.test(rawPlatform) && uaPlatformVersion) {
      const major = parseInt(uaPlatformVersion.split('.')[0] ?? '0', 10);
      if (major >= 13) refinedOs = 'Windows 11';
      else if (major > 0) refinedOs = 'Windows 10';
      else refinedOs = 'Windows';
    } else if (/android/i.test(rawPlatform) && uaPlatformVersion) {
      const major = uaPlatformVersion.split('.')[0];
      refinedOs = major ? `Android ${major}` : 'Android';
    } else {
      refinedOs = rawPlatform;
    }
  }

  return {
    ip: serverIp,
    deviceName: rawModel || undefined,
    os: refinedOs,
  };
}

export function upsertDeviceSession(
  existingDevices: DeviceSession[] | undefined,
  currentDevice: DeviceSession,
): DeviceSession[] {
  const list = existingDevices ?? [];
  const existing = list.find((d) => d.id === currentDevice.id);
  const resolvedName =
    currentDevice.deviceName || existing?.deviceName || existing?.label || currentDevice.label;
  const merged: DeviceSession = existing
    ? {
        ...existing,
        ...currentDevice,
        deviceName: resolvedName,
        label: resolvedName,
        ip: currentDevice.ip || existing.ip,
        firstSeenAt: existing.firstSeenAt,
        isConnected: true,
        disconnectedAt: undefined,
      }
    : {
        ...currentDevice,
        deviceName: resolvedName,
        label: resolvedName,
      };

  return [merged, ...list.filter((d) => d.id !== currentDevice.id)].slice(0, 20);
}

export function markDeviceDisconnected(
  existingDevices: DeviceSession[] | undefined,
  deviceId: string,
  nowIso?: string,
): DeviceSession[] {
  const now = nowIso ?? new Date().toISOString();
  return (existingDevices ?? []).map((d) =>
    d.id === deviceId
      ? {
          ...d,
          isConnected: false,
          lastActiveAt: now,
          disconnectedAt: now,
        }
      : d,
  );
}
