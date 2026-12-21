import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type Auth,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;

function getFirebaseAuthInstance(): Auth {
  if (cachedAuth) return cachedAuth;
  const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
  cachedApp = app;
  cachedAuth = getAuth(app);
  return cachedAuth;
}

export function isGoogleAuthClientConfigured(): boolean {
  return Boolean(
    firebaseConfig &&
      typeof firebaseConfig.apiKey === 'string' &&
      firebaseConfig.apiKey.length > 10 &&
      typeof firebaseConfig.authDomain === 'string' &&
      firebaseConfig.authDomain.length > 4 &&
      typeof firebaseConfig.projectId === 'string' &&
      firebaseConfig.projectId.length > 3,
  );
}

export type GooglePopupResult =
  | {
      ok: true;
      idToken: string;
      email: string | null;
      displayName: string | null;
      photoURL: string | null;
    }
  | {
      ok: false;
      cancelled?: boolean;
      error: string;
    };

export type FirebaseEmailSignInResult =
  | {
      ok: true;
      idToken: string;
      email: string;
      displayName: string | null;
      photoURL: string | null;
    }
  | {
      ok: false;
      code?: 'EMAIL_NOT_VERIFIED' | 'USER_NOT_FOUND_OR_INVALID' | 'PROVIDER_DISABLED' | 'RATE_LIMITED' | 'OTHER';
      email?: string;
      error: string;
    };

function getAuthErrorCode(err: unknown): string {
  return err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : '';
}

function getActionContinueUrl(): string | undefined {
  if (typeof window === 'undefined' || !window.location?.origin) return undefined;
  return window.location.origin;
}

function mapFirebaseAuthError(err: unknown): { error: string; cancelled?: boolean; code: string } {
  const code = getAuthErrorCode(err);
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return { code, error: 'Fenêtre de connexion Google fermée.', cancelled: true };
    case 'auth/popup-blocked':
      return {
        code,
        error: 'La fenêtre Google a été bloquée par votre navigateur. Autorisez les pop-ups puis réessayez.',
      };
    case 'auth/unauthorized-domain':
      return {
        code,
        error:
          'Ce domaine n’est pas encore autorisé dans Firebase Authentication (Authorized domains).',
      };
    case 'auth/network-request-failed':
      return { code, error: 'Erreur réseau pendant l’authentification. Vérifiez votre connexion internet.' };
    case 'auth/operation-not-allowed':
      return { code, error: 'Cette méthode de connexion n’est pas encore activée dans Firebase Authentication.' };
    case 'auth/email-already-in-use':
      // Anti-enumeration friendly wording
      return {
        code,
        error: 'Impossible de finaliser l’inscription avec cette adresse e-mail. Essayez de vous connecter.',
      };
    case 'auth/invalid-email':
      return { code, error: 'Adresse e-mail invalide.' };
    case 'auth/weak-password':
      return { code, error: 'Le mot de passe est trop faible (8 caractères minimum recommandés).' };
    case 'auth/too-many-requests':
      return {
        code,
        error: 'Trop de tentatives détectées. Patientez quelques minutes avant de réessayer.',
      };
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return { code, error: 'Adresse e-mail ou mot de passe incorrect.' };
    case 'auth/account-exists-with-different-credential':
      return {
        code,
        error: 'Un compte existe déjà avec cette adresse e-mail via une autre méthode de connexion.',
      };
    default:
      return { code, error: 'Impossible de finaliser l’opération d’authentification. Réessayez.' };
  }
}

export async function signInWithGooglePopup(): Promise<GooglePopupResult> {
  if (!isGoogleAuthClientConfigured()) {
    return {
      ok: false,
      error: 'La connexion Google n’est pas encore configurée.',
    };
  }
  try {
    const auth = getFirebaseAuthInstance();
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const credential = await signInWithPopup(auth, provider);
    const idToken = await credential.user.getIdToken(true);
    return {
      ok: true,
      idToken,
      email: credential.user.email,
      displayName: credential.user.displayName,
      photoURL: credential.user.photoURL,
    };
  } catch (err) {
    const mapped = mapFirebaseAuthError(err);
    return { ok: false, cancelled: mapped.cancelled, error: mapped.error };
  }
}

/**
 * Signs in with Firebase Email/Password, explicitly reloads server-side account status,
 * blocks access immediately if emailVerified === false, and signs out before returning.
 */
export async function signInWithFirebaseEmail(
  email: string,
  password: string,
): Promise<FirebaseEmailSignInResult> {
  if (!isGoogleAuthClientConfigured()) {
    return { ok: false, code: 'PROVIDER_DISABLED', error: 'Firebase Authentication n’est pas configuré.' };
  }
  const cleanEmail = email.trim().toLowerCase();
  try {
    const auth = getFirebaseAuthInstance();
    const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
    // Force fresh fetch from Firebase servers so confirmation links clicked moments ago are recognized
    await reload(cred.user);
    if (!cred.user.emailVerified) {
      // CRITICAL: Terminate unverified Firebase session immediately
      await signOut(auth).catch(() => undefined);
      return {
        ok: false,
        code: 'EMAIL_NOT_VERIFIED',
        email: cleanEmail,
        error:
          'Votre adresse e-mail n’est pas encore vérifiée. Cliquez sur le lien reçu par e-mail avant de vous connecter.',
      };
    }
    const idToken = await cred.user.getIdToken(true);
    return {
      ok: true,
      idToken,
      email: cred.user.email || cleanEmail,
      displayName: cred.user.displayName,
      photoURL: cred.user.photoURL,
    };
  } catch (err) {
    const mapped = mapFirebaseAuthError(err);
    if (mapped.code === 'auth/too-many-requests') {
      return { ok: false, code: 'RATE_LIMITED', error: mapped.error };
    }
    if (mapped.code === 'auth/operation-not-allowed') {
      return { ok: false, code: 'PROVIDER_DISABLED', error: mapped.error };
    }
    if (
      mapped.code === 'auth/invalid-credential' ||
      mapped.code === 'auth/user-not-found' ||
      mapped.code === 'auth/wrong-password'
    ) {
      return { ok: false, code: 'USER_NOT_FOUND_OR_INVALID', error: mapped.error };
    }
    return { ok: false, code: 'OTHER', error: mapped.error };
  }
}

/**
 * Re-sends the native Firebase verification link after validating credentials,
 * then immediately signs out again if still unverified.
 */
export async function resendFirebaseVerificationEmail(
  email: string,
  password: string,
): Promise<{ ok: true; alreadyVerified?: boolean } | { ok: false; error: string }> {
  if (!isGoogleAuthClientConfigured()) {
    return { ok: false, error: 'Firebase Authentication n’est pas configuré.' };
  }
  if (!password) {
    return {
      ok: false,
      error: 'Saisissez votre mot de passe pour renvoyer le lien de vérification.',
    };
  }
  try {
    const auth = getFirebaseAuthInstance();
    const cred = await signInWithEmailAndPassword(auth, email.trim().toLowerCase(), password);
    await reload(cred.user);
    if (cred.user.emailVerified) {
      await signOut(auth).catch(() => undefined);
      return { ok: true, alreadyVerified: true };
    }
    const continueUrl = getActionContinueUrl();
    await sendEmailVerification(
      cred.user,
      continueUrl ? { url: continueUrl } : undefined,
    );
    await signOut(auth).catch(() => undefined);
    return { ok: true, alreadyVerified: false };
  } catch (err) {
    const mapped = mapFirebaseAuthError(err);
    return { ok: false, error: mapped.error };
  }
}

/**
 * Sends a Firebase password reset email without ever revealing whether the email exists.
 */
export async function sendFirebasePasswordReset(email: string): Promise<{ ok: boolean; error?: string }> {
  if (!isGoogleAuthClientConfigured()) {
    return { ok: true };
  }
  try {
    const auth = getFirebaseAuthInstance();
    const continueUrl = getActionContinueUrl();
    await sendPasswordResetEmail(
      auth,
      email.trim().toLowerCase(),
      continueUrl ? { url: continueUrl } : undefined,
    );
    return { ok: true };
  } catch (err) {
    const code = getAuthErrorCode(err);
    // Anti-enumeration: treat unknown user identically to success
    if (code === 'auth/user-not-found' || code === 'auth/operation-not-allowed') {
      return { ok: true };
    }
    if (code === 'auth/too-many-requests') {
      return { ok: false, error: 'Trop de demandes. Patientez quelques minutes avant de réessayer.' };
    }
    if (code === 'auth/invalid-email') {
      return { ok: false, error: 'Adresse e-mail invalide.' };
    }
    return { ok: true };
  }
}

export async function signOutFirebaseClient(): Promise<void> {
  try {
    if (cachedApp && cachedAuth) {
      await signOut(cachedAuth);
    }
  } catch {
    // Non-blocking cleanup
  }
}
