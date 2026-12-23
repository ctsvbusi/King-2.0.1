# Guide de migration — Firebase Authentication → Supabase Auth
**Projet : King Yvan Digital Experience (DJASSA)**  
**Rôles autorisés uniquement :** `client` et `admin` *(aucun rôle vendeur)*.

---

## 1. Architecture cible

- **Frontend (`React + TypeScript + Vite`)** : utilise `@supabase/supabase-js` (`src/utils/supabaseClient.ts`) en mode **PKCE** avec stockage temporaire `sessionStorage` (effacé à la fermeture de l’onglet).
- **Backend (`Node.js + Express`)** : vérifie chaque jeton Supabase côté serveur via `supabase.auth.getUser(accessToken)` (`server/supabaseAuthVerifier.ts`), contrôle la vérification e-mail (`email_confirmed_at`), rattache ou crée le profil avec le rôle verrouillé (`client` par défaut), et émet un cookie de session durci `HttpOnly; Secure; SameSite=None; Partitioned`.
- **Base de données (`Supabase PostgreSQL`)** : RLS activé sur toutes les tables, helpers `klipora_current_profile_id()` et `klipora_is_admin()` basés sur `auth.uid()` (`supabase/migrations/004_supabase_auth_migration.sql`).
- **Firebase Authentication** : désactivé de tout flux d’exécution. Les jetons Firebase ne sont plus acceptés (`POST /api/auth/firebase` retiré). Le fichier `firebase-applet-config.json` et la colonne historique `profiles.firebase_uid` sont conservés temporairement pour l’inventaire et la réconciliation des anciens comptes.

---

## 2. Variables d’environnement requises

À renseigner dans vos paramètres de déploiement / `.env` local (ne jamais commiter de secrets) :

```env
# Frontend (publiques, préfixées VITE_)
VITE_SUPABASE_URL=https://VOTRE_PROJET.supabase.co
VITE_SUPABASE_ANON_KEY=VOTRE_CLE_PUBLIQUE_ANON

# Backend serveur (Express)
SUPABASE_URL=https://VOTRE_PROJET.supabase.co
SUPABASE_ANON_KEY=VOTRE_CLE_PUBLIQUE_ANON
# STRICTEMENT SERVEUR — ne jamais préfixer par VITE_ ni exposer au navigateur
SUPABASE_SERVICE_ROLE_KEY=VOTRE_CLE_SERVICE_ROLE
SUPABASE_STORAGE_BUCKET=klipora-private-files

# Sécurité serveur production
ALLOW_DEMO_AUTH=false
TRUST_PROXY=1
SESSION_SECRET=<chaine-aleatoire-min-24-caracteres>
ADMIN_PASSWORD=<mot-de-passe-admin-fort>
```

---

## 3. Migrations SQL à appliquer dans Supabase

Exécuter dans **Supabase Dashboard → SQL Editor** dans l’ordre exact :

1. `supabase/migrations/001_klipora_security_schema.sql`
2. `supabase/migrations/002_storage_buckets_policies.sql`
3. `supabase/migrations/003_djassa_security_hardening.sql`
4. `supabase/migrations/004_supabase_auth_migration.sql`

La migration `004` :
- conserve toutes les lignes et relations existantes ;
- rend `profiles.firebase_uid` optionnel (`NULL` autorisé, unicité préservée) ;
- ajoute `profiles.supabase_uid` (`uuid UNIQUE REFERENCES auth.users(id)`) ;
- ajoute le trigger `trg_profiles_prevent_escalation` interdisant à tout client de modifier `role`, `status`, `supabase_uid`, `firebase_uid` ou `email_verified` ;
- ajoute le trigger `on_auth_user_created_djassa` qui relie automatiquement par e-mail vérifié (sans doublon ni élévation de rôle) ou crée un profil strictement `'client'`.

---

## 4. Configuration de Supabase Auth (Dashboard)

Dans **Authentication → Providers → Email** :
- Activer **Enable Email provider**.
- Activer **Confirm email** (**obligatoire** : aucune session utilisable avant confirmation).
- Désactiver toute auto-confirmation.

Dans **Authentication → URL Configuration** :
- **Site URL** : `https://VOTRE_DOMAINE_PRODUCTION`
- **Redirect URLs** (ajouter toutes les URL autorisées) :
  - `http://localhost:3000/`
  - `https://ais-dev-t7tdnckhxafmklttsfgsof-615834207424.europe-west2.run.app/`
  - `https://ais-pre-t7tdnckhxafmklttsfgsof-615834207424.europe-west2.run.app/`
  - `https://VOTRE_DOMAINE_PRODUCTION/`

Dans **Authentication → Rate Limits** :
- Conserver / renforcer les limites d’envoi d’e-mails et de tentatives de connexion.

---

## 5. Configuration Google OAuth (Google Cloud Console + Supabase)

1. Dans **Google Cloud Console → APIs & Services → Credentials** :
   - Créer un **OAuth 2.0 Client ID** de type *Web application*.
   - **Authorized JavaScript origins** :
     - `https://VOTRE_PROJET.supabase.co`
     - `https://VOTRE_DOMAINE_PRODUCTION`
   - **Authorized redirect URIs** :
     - `https://VOTRE_PROJET.supabase.co/auth/v1/callback` *(exactement cette URL copiée depuis Supabase Dashboard → Authentication → Providers → Google)*.
2. Dans **Supabase Dashboard → Authentication → Providers → Google** :
   - Activer **Google**.
   - Coller le **Client ID** et le **Client Secret** Google.
   - Vérifier que **Skip nonce check** reste désactivé (mode sécurisé par défaut).
3. Écran de consentement OAuth : configurer le nom **DJASSA / King Yvan Digital Experience**, les domaines autorisés et les e-mails de contact.

---

## 6. Stratégie de migration des anciens comptes Firebase (sans perte de données)

**Ne supprimez jamais Firebase Authentication avant validation complète de toutes les étapes ci-dessous.**

1. **Inventaire** :
   - Exécuter localement : `npx tsx scripts/audit-firebase-migration.ts`
   - Exporter la liste des utilisateurs Firebase (sans mots de passe en clair) :
     `firebase auth:export firebase-users-backup.json --project gen-lang-client-0349858569`
   - Sauvegarder la base Supabase (`pg_dump` / export JSON sécurisé hors dépôt Git).
2. **Correspondance des profils** :
   - Pour chaque utilisateur Firebase, vérifier la ligne correspondante dans `public.profiles` via `firebase_uid` ou `lower(email)`.
   - Vérifier séparément les comptes **Google**, les comptes **e-mail/mot de passe** et les comptes **administrateur** (`role = 'admin'`).
3. **Comptes Google** :
   - Aucun mot de passe à transférer. Dès leur première connexion Google via Supabase OAuth, le trigger `djassa_handle_new_auth_user` + `POST /api/auth/supabase` rattache automatiquement `supabase_uid` au profil existant **sans créer de doublon** et en **conservant le rôle serveur exact**.
4. **Comptes e-mail / mot de passe** :
   - Les hashes de mots de passe Firebase (`scrypt` spécifique Google) **ne sont pas transférés en clair** ni importés aveuglément.
   - Procédure recommandée et sûre :
     1. Pré-créer les utilisateurs dans Supabase Auth via l’API Admin serveur (`email_confirm: true` uniquement pour ceux dont `emailVerified === true` dans Firebase) ou via invitation `inviteUserByEmail`.
     2. Inviter chaque utilisateur à utiliser le lien de **réinitialisation de mot de passe** (`resetPasswordForEmail`) pour définir un nouveau mot de passe fort.
     3. Une fois le lien validé, `supabase_uid` se rattache automatiquement à son profil existant (`legacy_migration_status = 'migrated'`).
5. **Comptes administrateur** :
   - Ne **jamais** promouvoir un compte en `admin` via le navigateur ou `user_metadata`.
   - Vérifier manuellement ou via requête SQL `service_role` :
     `UPDATE public.profiles SET role = 'admin' WHERE lower(email) = 'EMAIL_ADMIN_VERIFIE';`
6. **Décommissionnement final de Firebase Auth** *(uniquement après validation)* :
   - Vérifier que tous les utilisateurs actifs ont `legacy_migration_status = 'migrated'` ou un `supabase_uid` valide.
   - Désactiver les méthodes de connexion dans la console Firebase Auth, puis seulement retirer le paquet `firebase` et archiver `firebase-applet-config.json`.
