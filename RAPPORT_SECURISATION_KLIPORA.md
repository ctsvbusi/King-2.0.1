# Rapport final de sécurisation — KLIPORA (KING YVAN Digital Experience Platform)

Ce rapport répond point par point à la section 21 du document *Klipora — Prompt complet de sécurisation (Firebase Authentication • Supabase • GitHub)*, en respectant la contrainte **zéro service payant / zéro Cloudflare**.

---

## Légende des statuts

- **Intégré et testé** : implémenté dans le code et vérifié par test automatisé ou inspection d'exécution locale.
- **Intégré mais non testé** : implémenté dans le code, en attente de configuration ou d'un environnement externe pour exécution réelle.
- **Nécessitant une configuration manuelle** : dépend d'actions du propriétaire dans une console externe (Firebase, Supabase, GitHub, hébergeur).
- **Non réalisable avec les outils ou le forfait actuels** : requiert une offre payante, un service réseau périphérique ou une fonctionnalité non disponible gratuitement.

---

## 1. Vulnérabilités réellement trouvées lors de l'audit

1. **En-têtes d'identité falsifiables (`x-king-role`, `x-king-user-id`)** — *Corrigé* (`Intégré et testé`) : `server.ts` et `src/utils/buildApi.ts` faisaient confiance aux en-têtes HTTP envoyés par le navigateur pour accorder l'accès administrateur ou propriétaire.
2. **Routes administratives, de compilation et de publication non protégées** — *Corrigé* (`Intégré et testé`) : `/api/diagnostics`, `/api/queue`, `/api/builds/upload`, `/api/builds/:id/retry`, `/publish`, `/unpublish`, `DELETE /api/builds/:id`, `PUT/DELETE /api/projects/:id` étaient accessibles sans authentification ni contrôle de rôle côté serveur.
3. **Liste `/api/projects` trop permissive** — *Corrigé* (`Intégré et testé`) : retournait tous les projets partagés, y compris non publiés ou restreints, aux appelants non authentifiés.
4. **Previews `/api/previews/:buildId/inline` et `/previews/:buildId/*` sans contrôle d'accès ni CSP sandbox** — *Corrigé* (`Intégré et testé`) : tout build non publié ou privé était accessible par son identifiant, et les pages HTML statiques ouvertes directement n'imposaient pas `Content-Security-Policy: sandbox` sans `allow-same-origin`.
5. **Bypass de vérification d'origine via `X-Requested-With: KING-Platform`** — *Corrigé* (`Intégré et testé`) : contournait la validation de l'en-tête `Origin`.
6. **Absence d'en-têtes HTTP de sécurité globaux et CORS non restreint** — *Corrigé* (`Intégré et testé`) : pas de CSP, HSTS (HTTPS), `X-Content-Type-Options: nosniff`, `Referrer-Policy` ni `Permissions-Policy`.
7. **Authentification locale dans le navigateur (`localStorage`) avec mots de passe en clair** — *Corrigé pour les flux d'authentification* (`Intégré et testé`) : les connexions, inscriptions et changements de mot de passe passent désormais par l'API serveur avec hachage `scrypt` et jetons opaques en mémoire uniquement (plus de mot de passe stocké côté client lors de la connexion/inscription).
8. **Contrôles ZIP incomplets** — *Corrigé* (`Intégré et testé`) : manquait la détection du ratio de compression (ZIP bomb), la détection des collisions de casse (`App.tsx` / `app.tsx`), le filtrage des exécutables dangereux (`.exe`, `.dll`, `.ps1`, `.bat`, etc.), la vérification de signature binaire avant file d'attente, la longueur max de chemin et les noms réservés Windows (`CON`, `NUL`, etc.).
9. **Fichiers résiduels d'un ancien projet dans `server/data/` non exclus de Git** — *Protégé dans `.gitignore` / à valider par le propriétaire* (`Nécessitant une configuration manuelle`) : `.sec_hmac_key`, `.backup_master_key` et anciens fichiers JSON présents sur le disque local. Aucun fichier n'a été supprimé automatiquement afin de préserver les données.

---

## 2. Protections déjà présentes

- Désactivation de `x-powered-by` dans Express (`Intégré et testé`).
- Exécution des compilations ZIP dans un processus worker isolé (`server/buildWorker.ts`) avec variables d'environnement filtrées (aucune clé `GEMINI_API_KEY` ni token transmis au worker) et timeout maximal (`Intégré et testé`).
- Contrôle de chemin confiné (`resolveConfinedPath`), filtrage des fichiers sensibles (`.env`, clés) dans l'explorateur de code source et dans l'archive téléchargeable (`Intégré et testé`).
- Iframe de preview côté client (`SandboxedPreviewFrame.tsx`) déjà configurée avec `sandbox="allow-scripts allow-forms allow-modals allow-popups allow-downloads"` sans `allow-same-origin` et pont de ressources `postMessage` (`Intégré et testé`).
- Utilisation de `spawn(..., { shell: false })` évitant l'injection de commandes shell (`Intégré et testé`).

---

## 3. Protections ajoutées

- **Authentification serveur & sessions révocables** (`Intégré et testé`) : hachage `scrypt` avec sel aléatoire, comparaison temps constant, jetons opaques `ky_...` stockés uniquement hachés en SHA-256 côté serveur et conservés en mémoire JS côté client (jamais dans `localStorage`), révocation unitaire et révocation globale de toutes les sessions (`userTokenRevokedBefore`).
- **Vérification Firebase ID Token sans dépendance payante** (`Intégré mais non testé` — nécessite `FIREBASE_PROJECT_ID` réel) : vérifie `alg === 'RS256'`, `kid`, signature cryptographique contre les clés publiques JWKS de Google (`securetoken@system.gserviceaccount.com`), `iss`, `aud`, `exp`, `iat`, `sub` et révocation via `auth_time`.
- **RBAC strict & anti-élévation** (`Intégré et testé`) : `requireAuth` et `requireAdmin` reposent exclusivement sur `req.authCtx`. L'inscription force toujours `role: 'client'`.
- **En-têtes HTTP & CORS explicite** (`Intégré et testé`) : CSP global (autorisant l'aperçu AI Studio via `frame-ancestors`), HSTS conditionnel en HTTPS, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, allowlist CORS sur `/api/*` sans wildcard.
- **Anti-bot & rate limiting internes (sans Cloudflare)** (`Intégré et testé`) : fenêtres glissantes bornées par endpoint (`api-general`, `auth-login`, `auth-register`, `auth-forgot`, `form-guard`, `zip-upload`, `source-download`, `admin-api`, `preview-serve`), délais progressifs, score de risque décroissant, blocage temporaire automatique sur signaux multiples concordants.
- **Challenges signés HMAC & honeypots proportionnés** (`Intégré et testé`) : protection anti-rejeu par nonce, détection de soumissions anormalement rapides, honeypots cachés (`sr-only`, `aria-hidden="true"`, `tabIndex={-1}`, `autoComplete="off"`) ne perturbant pas les gestionnaires de mots de passe ni les lecteurs d'écran.
- **Garde anti-pollution de prototype** (`Intégré et testé`) : rejet automatique HTTP `400` des clés `__proto__`, `constructor`, `prototype` dans les corps JSON.
- **Défenses ZIP renforcées** (`Intégré et testé`) : pré-vérification magic bytes (`PK\x03\x04` / `PK\x05\x06` / `PK\x07\x08`), ratio de compression max `100:1` (> 1 Mo), collisions de chemins insensibles à la casse, filtrage des binaires/exécutables dangereux, noms réservés Windows, longueur max `240` caractères.
- **Centre de sécurité administrateur réel** (`Intégré et testé`) : nouvel onglet `Sécurité` dans `AdminLayout` connecté aux endpoints serveur réels (`/api/security/overview`, révocation de session/utilisateur, levée et création de blocages).
- **Messages d'erreur assainis** (`Intégré et testé`) : plus de traces de pile ni chemins internes exposés dans les réponses HTTP.

---

## 4. Fichiers modifiés et créés

### Fichiers créés
- `server/securityStore.ts` — Stockage atomique serveur (`storage/security-store.json`, mode `0600`) pour comptes, sessions hachées, événements de sécurité, blocages et mémoire de risque IP décroissante.
- `server/firebaseAuthVerifier.ts` — Vérificateur RS256 JWKS natif Node.js pour les Firebase ID tokens.
- `server/supabaseClient.ts` — Pont REST strictement serveur vers Supabase (`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`).
- `server/securityMiddleware.ts` — En-têtes HTTP, CORS explicite, rate limiting, challenge HMAC, évaluation honeypot, garde JSON, `attachAuthContext`, `requireAuth`, `requireAdmin`.
- `server/authRoutes.ts` — Endpoints `/api/auth/*` et `/api/security/*` (+ bootstrap initial sécurisé).
- `supabase/migrations/001_klipora_security_schema.sql` — Schéma PostgreSQL complet et politiques RLS (refus par défaut).
- `supabase/migrations/002_storage_buckets_policies.sql` — Buckets privés par défaut et politiques `storage.objects`.
- `.github/workflows/security-ci.yml` — Pipeline CI GitHub Actions (typecheck, build, scan de secrets, suite de tests).
- `src/components/SecurityHoneypot.tsx` — Champ piège accessible + hook `useFormSecurityChallenge`.
- `src/components/admin/AdminSecurityPanel.tsx` — Interface administrateur du centre de sécurité connectée aux données réelles.
- `scripts/verify-security.ts` — Suite automatisée des tests de sécurité locaux.
- `RAPPORT_SECURISATION_KLIPORA.md` — Présent rapport.

### Fichiers modifiés
- `server.ts` — Intégration de tous les middlewares de sécurité, routes auth/sécurité, RBAC, filtrage `/api/projects`, pré-contrôle ZIP, CSP sandbox sur les previews et assainissement des erreurs.
- `server/buildEngine.ts` — Renforcement des validations ZIP et export de `isUnsafeZipPath`, `isDangerousBinaryExt`, `extractZipSafely`.
- `src/utils/buildApi.ts` — Jeton `Bearer` en mémoire uniquement, suppression des en-têtes `X-King-Role` / `X-King-User-Id`, ajout des helpers auth et centre de sécurité.
- `src/hooks/usePlatformStore.ts` — Authentification, inscription, déconnexion et changement de mot de passe via le serveur ; plus de mots de passe écrits dans `localStorage` lors de ces flux.
- `src/components/AuthScreen.tsx` — Flux asynchrone, honeypot et challenge sur inscription / mot de passe oublié, réponse anti-énumération.
- `src/components/client/NewProjectWizard.tsx` — Vérification honeypot + challenge avant soumission d'une demande.
- `src/components/SandboxedPreviewFrame.tsx` — Envoi du jeton `Bearer` en mémoire pour charger les previews autorisées.
- `src/components/admin/AdminLayout.tsx`, `src/App.tsx`, `src/types.ts` — Ajout de l'onglet `Sécurité` (`ShieldCheck`).
- `src/components/admin/AdminSettings.tsx`, `src/components/client/ProfileView.tsx` — Support du changement de mot de passe asynchrone vérifié côté serveur (8 caractères min.).
- `.gitignore` — Exclusion de `server/data/`, `.supabase/`, clés privées, certificats et comptes de service.
- `.env.example` — Documentation des variables requises sans aucun secret.

---

## 5. Tables PostgreSQL et politiques RLS ajoutées

Fichier : `supabase/migrations/001_klipora_security_schema.sql` — Statut : **Nécessitant une configuration manuelle** (SQL prêt, à exécuter dans votre projet Supabase).

Tables créées (avec clés primaires, étrangères, contraintes `CHECK`, index et triggers `updated_at`) :
1. `profiles` (`firebase_uid` unique, `role`, `status`, etc.)
2. `projects` (propriétaire, `demo_access_mode`, `allowed_user_ids`, publication)
3. `project_requests` (demandes clients, statut, note admin)
4. `project_files` (métadonnées des fichiers privés liés aux buckets)
5. `conversations` et `messages`
6. `notifications`
7. `activity_logs`
8. `security_events` (journal append-only sans secret)
9. `user_sessions` (jetons hachés SHA-256 et révocation)
10. `blocked_entities` (blocages temporaires/permanents, recours)
11. `platform_settings` (`is_public`)

**Politiques RLS** : activées avec **refus par défaut** sur les 12 tables. Aucun accès `anon`. Les tables sensibles (`activity_logs`, `security_events`, `user_sessions`, `blocked_entities`) ont un `REVOKE ALL` pour `anon` et `authenticated`. Un utilisateur ne peut ni modifier son propre `role`/`status`, ni lire les projets privés ou fichiers d'un autre utilisateur.

---

## 6. Fonctionnement de l'intégration Firebase Authentication / Supabase

Statut : **Intégré mais non testé** (en attente des identifiants Firebase et Supabase du propriétaire).

- **Rôle de chaque brique** : Firebase Authentication gère l'identité (sans Firestore comme base principale et sans remplacement par Supabase Auth). Supabase PostgreSQL et Storage stockent les données métier et fichiers privés.
- **Flux vérifié côté serveur** (recommandé sur les forfaits gratuits sans configuration JWT tierce) :
  1. Le client s'authentifie (Firebase Auth ou session serveur opaque `ky_...`).
  2. Chaque requête envoie `Authorization: Bearer <token>`.
  3. Express vérifie cryptographiquement le Firebase ID token via les clés publiques JWKS de Google (ou vérifie le hash SHA-256 du jeton de session serveur) et contrôle `userTokenRevokedBefore`.
  4. Express associe l'UID Firebase au profil et vérifie côté serveur le rôle et la propriété.
  5. Seul le backend Express détient `SUPABASE_SERVICE_ROLE_KEY` pour exécuter les opérations autorisées.
  6. RLS reste actif en refus par défaut côté Supabase pour bloquer tout accès direct client/anon non autorisé.
- **Extension future** : si vous activez l'authentification tierce JWT dans Supabase, les politiques RLS basées sur `auth.jwt() ->> 'sub'` sont déjà incluses dans la migration 001.

---

## 7. Endpoints protégés

| Endpoint | Protection | Statut |
|---|---|---|
| `GET /api/health`, `GET /api/client-info` | Public + rate limit général | Intégré et testé |
| `GET /api/security/challenge`, `GET /api/auth/status` | Public + `no-store` + rate limit | Intégré et testé |
| `POST /api/auth/admin-claim` | Unique (1er démarrage si `ADMIN_PASSWORD` absent et démo désactivé) + `Origin` + rate limit | Intégré mais non testé |
| `POST /api/auth/login` | `Origin` + rate limit + `scrypt` + anti-énumération + blocage temp. force brute | Intégré et testé |
| `POST /api/auth/register` | `Origin` + rate limit + honeypot/challenge + rôle forcé `'client'` | Intégré et testé |
| `POST /api/auth/forgot-password` | `Origin` + rate limit + honeypot + réponse générique anti-énumération | Intégré et testé |
| `POST /api/security/verify-submission` | `Origin` + rate limit + honeypot/challenge | Intégré et testé |
| `POST /api/auth/logout`, `GET /api/auth/me`, `POST /api/auth/revoke-all`, `POST /api/auth/change-password`, `GET /api/security/my-risk` | `requireAuth` (sauf logout idempotent) + révocation | Intégré et testé |
| `GET /api/diagnostics`, `GET /api/queue`, `GET /api/builds`, `GET /api/builds/:id` | `adminApiLimiter` + `requireAdmin` | Intégré et testé |
| `POST /api/builds/upload`, `POST /api/builds/:id/retry` | `Origin` + `uploadLimiter` + `requireAdmin` + magic bytes ZIP | Intégré et testé |
| `POST /api/builds/:id/publish`, `POST /api/builds/:id/unpublish`, `DELETE /api/builds/:id` | `Origin` + `adminApiLimiter` + `requireAdmin` | Intégré et testé |
| `GET /api/projects` | Filtré côté serveur selon `req.authCtx` et `demoAccessMode` | Intégré et testé |
| `PUT /api/projects/:id`, `DELETE /api/projects/:id` | `Origin` + `adminApiLimiter` + `requireAdmin` | Intégré et testé |
| `GET /api/projects/:id/source/tree`, `/file`, `/raw`, `/download` | `downloadLimiter` + contrôle propriétaire/rôle/mode d'accès | Intégré et testé |
| `GET /api/previews/:buildId/inline`, `/previews/:buildId/*` | `previewLimiter` + contrôle d'accès + CSP `sandbox` sans `allow-same-origin` + `nosniff` | Intégré et testé |
| `GET /api/security/overview`, `POST /api/security/sessions/:id/revoke`, `POST /api/security/users/:id/revoke-all`, `POST /api/security/blocks`, `DELETE /api/security/blocks/:id` | `Origin` + `adminApiLimiter` + `requireAdmin` | Intégré et testé |

---

## 8. Règles de Storage

Fichier : `supabase/migrations/002_storage_buckets_policies.sql` — Statut : **Nécessitant une configuration manuelle**.

- 3 buckets **privés par défaut** (`public = false`) :
  - `klipora-private-files` (10 Mo max ; PNG, JPEG, WebP, PDF, TXT) — lecture/écriture/suppression restreintes au propriétaire (`<profile_uuid>/...`) ou admin.
  - `klipora-project-archives` (50 Mo max ; ZIP) — aucune policy directe client, accès exclusivement via Express.
  - `klipora-builds` (50 Mo max ; assets web statiques & ZIP) — aucune policy directe client, accès exclusivement via Express.
- Les noms de fichiers fournis par l'utilisateur ne sont jamais utilisés comme chemins de confiance côté serveur.

---

## 9. Fonctionnement des honeypots et du blocage proportionné

Statut : **Intégré et testé**.

- Présents sur l'inscription, la réinitialisation de mot de passe et le formulaire de demande de projet (`NewProjectWizard`).
- Volontairement **absents du formulaire de connexion** pour éviter les faux positifs des gestionnaires de mots de passe.
- Champ caché (`sr-only`, `aria-hidden="true"`, `tabIndex={-1}`, `autoComplete="off"`, `data-lpignore="true"`, `data-1p-ignore="true"`).
- **Gradation des réponses** :
  - 1 seul honeypot rempli : événement `honeypot_triggered` journalisé + léger délai (600 ms), **jamais de bannissement définitif**.
  - Signaux combinés (honeypot + rejeu de challenge + soumission < 900 ms ou dépassements répétés) : score de risque IP décroissant -> `challenged` (refus temporaire avec nouvelle vérification) puis `temp_blocked` (10–15 min).
  - Blocage permanent réservé à une action explicite de l'administrateur, avec motif et possibilité de levée/réexamen depuis l'onglet `Sécurité`.

---

## 10. Protection des archives ZIP et previews

Statut : **Intégré et testé**.

- Contrôle des magic bytes ZIP avant mise en file d'attente (`zip_rejected` journalisé en cas d'échec).
- Limites : taille compressée max, nombre max d'entrées, taille max par fichier, ratio de compression max `100:1` (anti ZIP bomb), longueur max de chemin `240` caractères.
- Rejet des traversées (`..`, chemins absolus, lecteurs Windows `C:\`), caractères de contrôle, `.ssh`/`.aws`, noms réservés Windows (`CON`, `NUL`, `COM1`...), collisions de chemins insensibles à la casse, liens symboliques et exécutables dangereux.
- Compilation dans un worker enfant isolé sans accès aux secrets applicatifs.
- Previews servies avec `Content-Security-Policy: sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads` (**sans `allow-same-origin`**) et `X-Content-Type-Options: nosniff` : le code importé ne peut accéder ni aux cookies, ni au `localStorage`, ni à la session de Klipora.

---

## 11. Tests exécutés et résultats réels

Commande exécutée : `npx tsx scripts/verify-security.ts`

- **T01** Isolation utilisateur A / B : **PASS** (`Intégré et testé`)
- **T02** Élévation de privilèges bloquée à l'inscription (`role: 'admin'` ignoré) : **PASS** (`Intégré et testé`)
- **T03** Routes protégées sans session (`401`) & en-têtes falsifiés `X-King-Role: admin` ignorés (`401`) : **PASS** (`Intégré et testé`)
- **T04** Jeton opaque invalide & JWT Firebase malformé (`alg: none`) refusés (`401`) : **PASS** (`Intégré et testé`)
- **T05** Anti force brute sur connexion (blocage temporaire `429`) : **PASS** (`Intégré et testé`)
- **T06-T07** Honeypot proportionné (journalisé + temporisé, non banni sur un seul hit) & rejeu de challenge bloqué : **PASS** (`Intégré et testé`)
- **T08** ZIP path traversal, collision de casse et `malware.exe` rejetés/filtrés : **PASS** (`Intégré et testé`)
- **T09** Anti ZIP bomb (archive 2 165 o → 2 Mo rejetée avant épuisement mémoire) : **PASS** (`Intégré et testé`)
- **T10** CSP sandbox sans `allow-same-origin` + `X-Content-Type-Options: nosniff` sur preview : **PASS** (`Intégré et testé`)
- **T11** Rejet `__proto__` (`400`) & 0 occurrence de `dangerouslySetInnerHTML` dans `src/` : **PASS** (`Intégré et testé`)
- **T12** Révocation immédiate de session (`GET /api/auth/me` retourne `401`) : **PASS** (`Intégré et testé`)
- **T13** Client authentifié bloqué sur routes admin (`403`) : **PASS** (`Intégré et testé`)
- **T16** Hygiène des secrets dans `src/` et `.gitignore` : **PASS** (`Intégré et testé`)
- **T14** RLS multi-utilisateurs sur Supabase PostgreSQL réel : **SKIP** (`Nécessitant une configuration manuelle`)
- **T15** Isolation des buckets Supabase Storage privés réels : **SKIP** (`Nécessitant une configuration manuelle`)

---

## 12. Problèmes non résolus / éléments à vérifier par le propriétaire

- **Dossier résiduel `server/data/` et fichiers `src/data/` hérités d'un ancien projet** (`Nécessitant une configuration manuelle`) : `server/data/` contient 15 fichiers résiduels (dont `.sec_hmac_key`, `.backup_master_key`) ignorés par `.gitignore`. De même, `tsc --noEmit` signale des erreurs de types préexistantes dans 5 fichiers mock inutilisés (`src/data/adminMockData.ts`, `advertisingMockData.ts`, `companyMockData.ts`, `deliveryCompaniesData.ts`, `mockData.ts`). Aucun de ces fichiers n'a été supprimé sans votre validation. Zero erreur TypeScript dans le code serveur et client actif de Klipora.
- **Dépôt Git non initialisé localement** (`Nécessitant une configuration manuelle`) : aucun dossier `.git` détecté dans cet environnement.
- **Synchronisation des données catalogue côté client** (`Intégré mais non testé`) : le catalogue de démonstration initial (`SEED_DATABASE`), les discussions et demandes client utilisent encore le stockage local du navigateur en prévisualisation tant que le projet Supabase distant n'est pas connecté.
- **Protection réseau / DDoS volumétrique** (`Non réalisable avec les outils ou le forfait actuels`) : sans service réseau périphérique payant, le code Node/Express limite les abus applicatifs mais ne peut absorber seul une attaque DDoS volumétrique.

---

## 13. Variables d'environnement à configurer (aucune valeur secrète affichée)

Voir `.env.example` :
- `APP_URL`, `ALLOWED_ORIGINS`
- `SESSION_SECRET` (min. 24 caractères aléatoires)
- `ADMIN_PASSWORD` (min. 8 caractères, recommandé en production)
- `ALLOW_DEMO_AUTH` (`false` en production)
- `FIREBASE_PROJECT_ID`, `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`
- `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (**serveur uniquement**), `SUPABASE_STORAGE_BUCKET`
- `GEMINI_API_KEY` (si fonctionnalités IA activées)

---

## 14. Étapes manuelles nécessaires & procédure de sauvegarde / retour arrière

1. **Firebase Console (offre Spark gratuite)** :
   - Activer *Authentication → Email/Password*.
   - Activer la vérification e-mail et configurer les modèles d'e-mail de réinitialisation.
   - Copier `FIREBASE_PROJECT_ID` dans les secrets de votre hébergeur (ne pas activer Firestore comme base principale).
2. **Supabase (offre gratuite)** :
   - Créer un projet gratuit (surveiller la pause automatique après inactivité et les quotas disque/bande passante).
   - Dans *SQL Editor*, exécuter `supabase/migrations/001_klipora_security_schema.sql` puis `supabase/migrations/002_storage_buckets_policies.sql`.
   - Copier `SUPABASE_URL`, `SUPABASE_ANON_KEY` et `SUPABASE_SERVICE_ROLE_KEY` dans les variables **serveur uniquement**.
   - Exécuter ensuite un test multi-utilisateurs (T14 et T15) avec deux comptes distincts pour valider les politiques RLS et Storage réelles.
3. **Production & comptes démo** :
   - Définir `NODE_ENV=production`, `ALLOW_DEMO_AUTH=false`, `SESSION_SECRET` aléatoire fort et `ADMIN_PASSWORD` (ou utiliser une seule fois `/api/auth/admin-claim`).
4. **GitHub** :
   - Initialiser Git (`git init`), vérifier `git status` pour confirmer que `.env*` (sauf `.env.example`), `storage/` et `server/data/` ne sont **pas** suivis, puis pousser vers un dépôt privé. Le workflow `.github/workflows/security-ci.yml` s'exécutera automatiquement.
5. **Nettoyage résiduel** :
   - Vérifier si les fichiers de `server/data/` peuvent être archivés/supprimés manuellement.
6. **Sauvegardes & retour arrière (forfait gratuit)** :
   - Le forfait gratuit Supabase ne garantit pas la restauration automatique *Point-in-Time* (PITR). Utilisez périodiquement `pg_dump` (ou l'export CSV/SQL) vers un stockage chiffré séparé (ne jamais confondre sauvegarde du code GitHub et sauvegarde de la base Supabase).
   - Avant toute migration destructive, créez une branche Git de sauvegarde et un export SQL daté, puis testez la restauration sur un second projet gratuit avant d'appliquer en production.

---

## 15. Limites du forfait gratuit et risques résiduels

- **Stockage local éphémère** : tant que Supabase Storage / GCS / S3 n'est pas configuré, `storage/` (builds, archives et `security-store.json`) réside sur le disque conteneur et peut être réinitialisé lors d'un redémarrage.
- **Compteurs de rate limiting en mémoire** : efficaces sur une instance unique ; en déploiement multi-instances, un magasin partagé (Redis/PostgreSQL) est requis pour une cohérence globale.
- **DDoS volumétrique & WAF périphérique** : non couverts gratuitement au niveau applicatif (`Non réalisable avec les outils ou le forfait actuels`).
- **MFA avancé, alertes SMS/SIEM temps réel et PITR automatisé** : souvent limités aux offres supérieures selon le fournisseur (`Non réalisable avec les outils ou le forfait actuels`).
- **Stockage catalogue client** : tant que la migration complète des CRUD métiers vers Supabase n'est pas activée avec vos clés distantes, les interactions locales de démonstration restent persistées côté navigateur.
