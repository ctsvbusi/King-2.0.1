# Guide de migration — Authentification Supabase & Base PostgreSQL
**Projet : King Yvan Digital Experience (DJASSA)**  
**Rôles autorisés uniquement :** `client` et `admin` *(aucun rôle vendeur n’existe dans le code)*.

---

## 1. Architecture actuelle

- **Frontend (`React + TypeScript + Vite`)** : utilise `@supabase/supabase-js` (`src/utils/supabaseClient.ts`) en mode **PKCE** avec stockage temporaire `sessionStorage` (ou `localStorage` selon « Se souvenir de moi »).
- **Backend (`Node.js + Express` / Vercel serverless `api/index.ts`)** :
  - Vérifie chaque jeton Supabase côté serveur via `supabase.auth.getUser(accessToken)` (`server/supabaseAuthVerifier.ts`).
  - Lit le rôle administrateur depuis `auth.users.raw_app_meta_data.role` (`user.app_metadata.role` uniquement, **jamais** `user_metadata`) ET/OU la table `public.profiles` (`role`, `status`).
  - Bloque strictement les comptes `suspended` ou `banned` et protège toutes les routes `/api/admin/*`.
  - Émet un cookie de session durci `HttpOnly; Secure; SameSite=None; Partitioned`.
- **Base de données (`Supabase PostgreSQL`)** :
  - 15 tables `public` avec RLS activée partout et privilèges par colonne.
  - Liaison principale par `profiles.supabase_uid` → `auth.users(id)`.
  - La colonne `profiles.firebase_uid` est **optionnelle (`NULL` autorisé)** et conservée uniquement pour la réconciliation historique.
  - `klipora_is_admin()` autorise un profil **actif** (`status = 'active'`) ayant `profiles.role = 'admin'` **ou** `auth.jwt() -> 'app_metadata' ->> 'role' = 'admin'`.
- **Firebase Authentication** : retiré de tout flux d’exécution (`POST /api/auth/firebase` retourne `404`).

---

## 2. Variables d’environnement requises (Vercel & local)

À renseigner dans **Vercel → Project Settings → Environment Variables** (ne jamais commiter de secrets dans GitHub) :

```env
# Frontend (publiques, préfixées VITE_)
VITE_SUPABASE_URL=https://VOTRE_PROJET.supabase.co
VITE_SUPABASE_ANON_KEY=VOTRE_CLE_PUBLIQUE_ANON

# Backend serveur (Express / Vercel api/index.ts)
SUPABASE_URL=https://VOTRE_PROJET.supabase.co
SUPABASE_ANON_KEY=VOTRE_CLE_PUBLIQUE_ANON
# STRICTEMENT SERVEUR — ne jamais préfixer par VITE_ ni exposer au navigateur
SUPABASE_SERVICE_ROLE_KEY=VOTRE_CLE_SERVICE_ROLE
SUPABASE_STORAGE_BUCKET=klipora-private-files

# Sécurité serveur production
APP_URL=https://VOTRE_DOMAINE_VERCEL
ALLOW_DEMO_AUTH=false
TRUST_PROXY=1
SESSION_SECRET=<chaine-aleatoire-min-24-caracteres>
```

---

## 3. Ordre exact d’exécution SQL dans Supabase

### Option A — Recommandée pour une base `public` vide (tout-en-un)

Ouvrir **Supabase Dashboard → SQL Editor → New query**, coller **intégralement** et exécuter :

- `supabase/DJASSA_COMPLETE_SETUP.sql`

Ce script est idempotent et non destructif : il crée les 15 tables `public`, les 3 buckets Storage privés, les triggers sécurisés, toutes les politiques RLS et synchronise le compte administrateur `kingyvan687@gmail.com` **sans modifier son mot de passe**.

### Option B — Exécution incrémentale des migrations (ordre strict)

Si vous exécutez les fichiers de `supabase/migrations/` un par un dans **Supabase SQL Editor** :

1. `supabase/migrations/001_klipora_security_schema.sql` *(crée les 13 tables métier/sécurité avec `supabase_uid` et le schéma `user_sessions`/`blocked_entities` aligné sur `server/supabaseClient.ts`)*
2. `supabase/migrations/002_storage_buckets_policies.sql` *(crée les 3 buckets privés et les politiques `storage.objects` durcies)*
3. `supabase/migrations/003_djassa_security_hardening.sql` *(crée `rate_limit_buckets`, la RPC `djassa_check_rate_limit` et confirme `auth_provider` `'supabase'`)*
4. `supabase/migrations/004_supabase_auth_migration.sql` *(installe le trigger `SECURITY INVOKER` anti-élévation, le trigger `auth.users -> public.profiles` sans auto-liaison admin par e-mail, les droits par colonne et `klipora_is_admin()` aligné avec `app_metadata.role`)*
5. `supabase/migrations/005_otp_guards_and_hardening.sql` *(crée `otp_rate_limits` et `cleanup_expired_otp_rate_limits()` pour `service_role` seul)*
6. `supabase/migrations/006_configure_admin_kingyvan.sql` *(synchronise `kingyvan687@gmail.com` en `role = 'admin'`, `status = 'active'` sans modifier son mot de passe et sans écraser de profil tiers)*

> **Cause de l’erreur `ERROR: 42P01: relation "public.profiles" does not exist` :** les fichiers `004` et `006` modifient `public.profiles` mais ne la créent pas. Il faut exécuter d’abord `DJASSA_COMPLETE_SETUP.sql` (Option A) ou les migrations `001` → `005` avant `006` (Option B).

---

## 4. Configuration Supabase Auth (Dashboard)

Dans **Authentication → Providers → Email** :
- Activer **Enable Email provider**.
- Activer **Confirm email**.
- Voir `supabase/OTP_AUTH_CONFIG.md` pour l’expiration OTP (`300` s) et le SMTP.

Dans **Authentication → URL Configuration** :
- **Site URL** : votre URL de production Vercel (`https://...`).
- **Redirect URLs** :
  - `http://localhost:3000/**`
  - `https://VOTRE_DOMAINE_VERCEL/**`

---

## 5. Vérification du compte administrateur (`kingyvan687@gmail.com`)

1. Ne créez **pas** de deuxième compte et ne modifiez **pas** le mot de passe.
2. Vérifiez dans **Supabase SQL Editor** :

```sql
SELECT
  u.id AS auth_user_id,
  u.email AS auth_email,
  u.email_confirmed_at IS NOT NULL AS email_confirme,
  u.banned_until,
  u.raw_app_meta_data ->> 'role' AS auth_app_role,
  p.id AS profile_id,
  p.supabase_uid,
  p.role AS profile_role,
  p.status AS profile_status
FROM auth.users u
LEFT JOIN public.profiles p ON p.supabase_uid = u.id
WHERE lower(u.email) = 'kingyvan687@gmail.com';
```

Résultat attendu : `email_confirme = true`, `banned_until IS NULL`, `auth_app_role = 'admin'`, `profile_role = 'admin'`, `profile_status = 'active'`, `supabase_uid = auth_user_id`.

---

## 6. Note sur les anciens comptes Firebase (optionnel)

- Aucune donnée Firebase n’est requise pour les nouveaux comptes Supabase Auth.
- Si d’anciens profils ont un `firebase_uid` et `supabase_uid IS NULL`, leur rattachement automatique par e-mail vérifié ne s’applique **qu’aux comptes `role = 'client'` actifs**.
- Un compte `role = 'admin'` ne peut **jamais** être rattaché automatiquement par simple e-mail : sa liaison doit être faite manuellement par UID dans SQL Editor.
