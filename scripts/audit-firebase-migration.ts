import fs from 'node:fs';
import path from 'node:path';

/**
 * Read-only audit script for the Firebase Auth -> Supabase Auth migration.
 * Never modifies accounts, never exports passwords, and never deletes Firebase data.
 */

interface StoredAccount {
  id: string;
  email: string;
  role: string;
  status: string;
  emailVerified?: boolean;
  firebaseUid?: string;
  supabaseUid?: string;
  passwordHash?: string;
}

const root = process.cwd();
const storePath = path.resolve(root, 'storage', 'security-store.json');

console.log('=== AUDIT DE MIGRATION FIREBASE AUTH -> SUPABASE AUTH (LECTURE SEULE) ===\n');

const removedFiles = ['server/firebaseAuthVerifier.ts', 'src/utils/firebaseClient.ts'];
for (const rel of removedFiles) {
  const exists = fs.existsSync(path.join(root, rel));
  console.log(`${exists ? 'WARN' : 'OK  '}  Ancien module retiré : ${rel} (${exists ? 'ENCORE PRÉSENT' : 'supprimé'})`);
}

const newFiles = [
  'server/supabaseAuthVerifier.ts',
  'src/utils/supabaseClient.ts',
  'supabase/migrations/004_supabase_auth_migration.sql',
  'supabase/MIGRATION_GUIDE.md',
];
for (const rel of newFiles) {
  const exists = fs.existsSync(path.join(root, rel));
  console.log(`${exists ? 'OK  ' : 'FAIL'}  Fichier migration : ${rel} (${exists ? 'présent' : 'manquant'})`);
}

const typesSrc = fs.readFileSync(path.join(root, 'src/types.ts'), 'utf8');
const rolesOk = /export type UserRole = 'client' \| 'admin';/.test(typesSrc);
console.log(`${rolesOk ? 'OK  ' : 'FAIL'}  Rôles strictement limités à 'client' | 'admin' dans src/types.ts`);

console.log('\n--- Inventaire des comptes locaux serveur (storage/security-store.json) ---');
if (!fs.existsSync(storePath)) {
  console.log('Aucun fichier storage/security-store.json présent (base locale vierge).');
} else {
  const raw = JSON.parse(fs.readFileSync(storePath, 'utf8')) as { accounts?: StoredAccount[] };
  const accounts = Array.isArray(raw.accounts) ? raw.accounts : [];
  const admins = accounts.filter((a) => a.role === 'admin');
  const clients = accounts.filter((a) => a.role === 'client');
  const unknownRoles = accounts.filter((a) => a.role !== 'client' && a.role !== 'admin');
  const legacyFb = accounts.filter((a) => Boolean(a.firebaseUid));
  const linkedSb = accounts.filter((a) => Boolean(a.supabaseUid));
  const pendingLink = accounts.filter((a) => Boolean(a.firebaseUid) && !a.supabaseUid);

  console.log(`Total comptes           : ${accounts.length}`);
  console.log(`- Administrateurs       : ${admins.length}`);
  console.log(`- Clients               : ${clients.length}`);
  console.log(`- Rôles invalides       : ${unknownRoles.length}`);
  console.log(`- Avec firebaseUid      : ${legacyFb.length}`);
  console.log(`- Liés à supabaseUid    : ${linkedSb.length}`);
  console.log(`- À relier (migration)  : ${pendingLink.length}`);

  if (pendingLink.length > 0) {
    console.log('\nComptes historiques restant à lier lors de leur prochaine connexion Supabase (e-mail masqué) :');
    for (const acc of pendingLink) {
      const [l = '', d = ''] = acc.email.split('@');
      const masked = `${l.slice(0, 2)}***@${d}`;
      console.log(`  - ${acc.id} | ${masked} | role=${acc.role} | verified=${Boolean(acc.emailVerified)}`);
    }
  }
}

console.log('\nNote : Les utilisateurs Firebase distants doivent être exportés manuellement via Firebase CLI');
console.log('       (voir supabase/MIGRATION_GUIDE.md). Aucun mot de passe n’est lu ni affiché par ce script.');
