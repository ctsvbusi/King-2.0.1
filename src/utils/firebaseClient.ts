import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { GoogleAuthProvider, getAuth, signInWithPopup, signOut, type Auth } from 'firebase/auth';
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

function mapFirebaseAuthError(err: unknown): { error: string; cancelled?: boolean } {
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : '';
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return { error: 'Fenêtre de connexion Google fermée.', cancelled: true };
    case 'auth/popup-blocked':
      return {
        error: 'La fenêtre Google a été bloquée par votre navigateur. Autorisez les pop-ups puis réessayez.',
      };
    case 'auth/unauthorized-domain':
      return {
        error:
          'Ce domaine n’est pas encore autorisé dans Firebase Authentication (Authorized domains).',
      };
    case 'auth/network-request-failed':
      return { error: 'Erreur réseau pendant la connexion Google. Vérifiez votre connexion internet.' };
    case 'auth/operation-not-allowed':
      return { error: 'La connexion Google n’est pas activée dans la console Firebase.' };
    case 'auth/account-exists-with-different-credential':
      return {
        error: 'Un compte existe déjà avec cette adresse e-mail via une autre méthode de connexion.',
      };
    default:
      return { error: 'Impossible de finaliser la connexion avec Google. Réessayez.' };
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

export async function signOutFirebaseClient(): Promise<void> {
  try {
    if (cachedApp && cachedAuth) {
      await signOut(cachedAuth);
    }
  } catch {
    // Non-blocking cleanup
  }
}
