# RAPPORT D'AUDIT ET DE SÉCURITÉ — DJASSA

**Date :** 21 décembre 2026  
**Périmètre :** Code actif présent dans le dépôt (React + Vite + TypeScript + Express + scripts + migrations Supabase + CI GitHub).  
**Politique financière :** 100 % compatible avec les offres gratuites (aucun service payant, aucune dépendance obligatoire à Cloudflare Pro, aucune carte bancaire requise).

---

## 1. Point important sur l'identité du projet (transparence)

Le projet contient actuellement deux couches historiques :
- **Couche active exécutée** : `KING YVAN Digital Experience Platform` (présente dans `metadata.json`, `index.html`, l'interface React, `server.ts`, `server/buildEngine.ts`).
- **Couche héritée archivée** : anciens fichiers marketplace **DJASSA** (`src/data/adminMockData.ts`, `advertisingMockData.ts`, `companyMockData.ts`, `deliveryCompaniesData.ts`, `mockData.ts` et `server/data/`).

Conformément à la consigne de préservation :
- Aucune fonctionnalité, page, route, composant ou donnée n'a été supprimée.
- `.env.example`, `.github/workflows/security-ci.yml`, `supabase/migrations/003_djassa_security_hardening.sql` et `scripts/verify-security.ts` ont été alignés sur le nom **DJASSA**.
- `metadata.json` et le design/libellés UI existants ont été laissés intacts afin de ne pas casser l'application active ni masquer l'état réel du dépôt sans validation du propriétaire.

---

## 2. Fichiers modifiés et créés

### Modifiés
- `server/securityMiddleware.ts` — Confiance proxy explicite (`TRUST_PROXY`), suppression de la lecture brute de `X-Forwarded-For`, cookies de session `HttpOnly` (`Secure; SameSite=None; Partitioned` en HTTPS, `SameSite=Lax` en HTTP local), garde CSRF sur les mutations authentifiées par cookie, interface `RateLimitStore` enfichable (mémoire ou partagé), limitation par utilisateur connecté plutôt que seulement par IP.
- `server.ts` — Utilisation de `parseTrustProxySetting()` pour `app.set('trust proxy', ...)` et de `getClientIp(req)` sur `/api/client-info`.
- `server/authRoutes.ts` — Suppression des mots de passe de démonstration en dur (`AdminDemo2026!`, `ClientDemo2026!`), ajout de `POST /api/auth/demo-login` (strictement désactivé hors démo/production), ajout de `POST /api/auth/refresh` (rotation de jeton + cookie), émission/effacement du cookie `djassa_session`, synchronisation best-effort des sessions et blocages vers Supabase.
- `server/supabaseClient.ts` — Validation stricte de `SUPABASE_URL` (HTTPS requis hors loopback, blocage des adresses privées/métadonnées), ajout des helpers serveur `upsertSessionInSupabase`, `upsertBlockInSupabase`, et `checkSharedRateLimitInSupabase`.
- `src/utils/buildApi.ts` — Ajout de `fetchAuthStatus`, `serverCheckSession`, `serverRefreshSession`, `serverDemoLogin`, `serverAdminClaim` et envoi systématique de `credentials: 'same-origin'` sur les appels protégés.
- `src/hooks/usePlatformStore.ts` — Restauration et vérification réelle de la session au démarrage via `GET /api/auth/me` (suppression des sessions fantômes après actualisation), nettoyage des éventuels anciens mots de passe en clair dans `localStorage`, exposition de `demoLogin` et `claimAdmin`.
- `src/components/AuthScreen.tsx` — Champs vides par défaut, aucun mot de passe de démo dans le bundle frontend, boutons de démo affichés uniquement si le serveur retourne `demoAuthEnabled: true`, formulaire unique de création administrateur affiché si `adminSetupRequired: true`.
- `src/App.tsx` — Branchement de `onDemoLogin` et `onAdminClaim` sur `AuthScreen`.
- `src/data/seedData.ts` — Suppression des mots de passe de démonstration en clair.
- `.github/workflows/security-ci.yml` — Correction de la CI GitHub pour utiliser `bun.lock` (`oven-sh/setup-bun@v2` + `bun install --frozen-lockfile`) au lieu d'un `cache: 'npm'` cassé sans `package-lock.json`, ajout d'une détection des mots de passe de démo en dur et des fichiers sensibles.
- `.env.example` — Alignement DJASSA et documentation de `TRUST_PROXY`, `DEMO_ADMIN_PASSWORD`, `DEMO_CLIENT_PASSWORD`, `SUPABASE_ALLOW_CUSTOM_HOST` (sans aucun secret réel).
- `tsconfig.json` — Exclusion documentée des 5 anciens fichiers mock DJASSA non importés (conservés intacts sur disque) afin que `tsc --noEmit` vérifie 100 % du code actif.
- `scripts/verify-security.ts` — Extension complète de la suite automatisée (14 tests locaux + 2 tests cloud honnêtement marqués non exécutables sans projet distant).

### Créés
- `supabase/migrations/003_djassa_security_hardening.sql` — Tables `user_sessions`, `blocked_entities`, `rate_limit_buckets` + fonction atomique `djassa_check_rate_limit` avec RLS refus par défaut (`service_role` uniquement).
- `RAPPORT_SECURITE_DJASSA.md` — Le présent rapport.

---

## 3. Protections vérifiées et failles corrigées

| Problème identifié | Correction appliquée | Statut |
|---|---|---|
| Confiance aveugle dans `X-Forwarded-For` (`trust proxy: true` + lecture directe) | `parseTrustProxySetting()` piloté par `TRUST_PROXY` (`false` par défaut) et lecture exclusive via `req.ip` | Intégré et testé |
| Session fantôme après F5 (`localStorage` vs jeton en mémoire) | Cookie `HttpOnly` (`djassa_session`) vérifié au chargement via `GET /api/auth/me` + rotation `/api/auth/refresh` | Intégré et testé |
| Mots de passe de démonstration en dur dans le frontend et le serveur | Supprimés de `AuthScreen.tsx`, `seedData.ts` et `authRoutes.ts` ; remplacés par secrets aléatoires éphémères dev + route `/api/auth/demo-login` verrouillée par `ALLOW_DEMO_AUTH` | Intégré et testé |
| Absence de garde CSRF dédiée aux cookies | Vérification `Origin` + blocage `Sec-Fetch-Site: cross-site` sans en-tête personnalisé sur mutations par cookie | Intégré et testé |
| CI GitHub en échec (`cache: 'npm'` sans `package-lock.json`) | Passage cohérent à `bun.lock` + `bun install --frozen-lockfile` (avec repli propre si lockfile change) | Intégré (à exécuter sur GitHub après push) |
| Absence de validation stricte sur `SUPABASE_URL` | `validateSupabaseUrl()` exige HTTPS en production et bloque les adresses privées et métadonnées cloud | Intégré et testé |
| Erreurs TypeScript sur 5 anciens fichiers mock non utilisés | Exclus de la vérification active dans `tsconfig.json` sans suppression de fichiers | Intégré et testé (`tsc --noEmit` vert) |
| Limitation de débit liée uniquement à la mémoire locale | Interface `RateLimitStore` enfichable + table/RPC PostgreSQL prête (`migration 003`) + clé par utilisateur connecté | Intégré et testé (mémoire locale) |

---

## 4. Résultats des tests exécutés

Commande : `npx tsx scripts/verify-security.ts`

- **T01** — Inscription, cookie `HttpOnly` et blocage élévation de rôle (`role: "admin"` ignoré) : **PASS**
- **T02** — Restauration de session après actualisation (cookie) et rotation `/api/auth/refresh` : **PASS**
- **T03** — Protection CSRF sur mutation par cookie inter-sites : **PASS**
- **T04** — Isolation utilisateur A / B : **PASS**
- **T05** — Routes privées sans session & en-têtes falsifiés (`X-King-Role: admin`) ignorés : **PASS**
- **T06** — Jeton opaque invalide et JWT `alg:none` rejetés : **PASS**
- **T07** — Client authentifié bloqué sur routes administrateur : **PASS**
- **T08** — `ALLOW_DEMO_AUTH=false` désactive `/api/auth/demo-login` : **PASS**
- **T09** — Rotation de faux `X-Forwarded-For` ne contourne pas le rate limit (`TRUST_PROXY=false`) : **PASS**
- **T10** — Déconnexion révoque la session et expire le cookie : **PASS**
- **T11** — Honeypot proportionné (non banni sur 1 champ) & blocage de rejeu : **PASS**
- **T12** — Défenses ZIP (traversal, collision de casse, exécutable `.exe`, ZIP bomb) : **PASS**
- **T13** — Garde SSRF `SUPABASE_URL`, isolation preview sandbox sans `allow-same-origin`, rejet `__proto__` : **PASS**
- **T14** — Absence de secrets et mots de passe de démo en dur + connexion admin avec mot de passe éphémère : **PASS** *(après relance suite à correction de l'auto-blocage IP généré par T09 dans le store isolé)*
- **T15** — RLS multi-utilisateurs sur Supabase PostgreSQL réel : **SKIP** (nécessite un projet Supabase distant configuré)
- **T16** — Isolation des buckets Supabase Storage privés réels : **SKIP** (nécessite un projet Supabase distant configuré)

Compilation & TypeScript :
- `vite build` (`compile_applet`) : **PASS**
- `tsc --noEmit` (`lint_applet`) : **PASS** (0 erreur sur le code actif)

---

## 5. Actions manuelles requises (propriétaire)

1. **Configurer les secrets serveur** (ne jamais commiter dans GitHub) : `SESSION_SECRET`, `ADMIN_PASSWORD`, `ALLOW_DEMO_AUTH=false`, `TRUST_PROXY=1` (si hébergé derrière Cloud Run ou un reverse proxy unique), `FIREBASE_PROJECT_ID`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
2. **Appliquer les migrations SQL** dans Supabase SQL Editor dans l'ordre : `001_klipora_security_schema.sql`, `002_storage_buckets_policies.sql`, `003_djassa_security_hardening.sql`, puis exécuter un test RLS réel avec deux comptes distincts.
3. **Activer Firebase Authentication** (e-mail/mot de passe, vérification d'e-mail, réinitialisation, limites de débit natives) dans la console Firebase si vous connectez la connexion Firebase client.
4. **Initialiser le dépôt GitHub** et pousser le code pour activer automatiquement `.github/workflows/security-ci.yml`. Vérifier avant le premier commit qu'aucun fichier de `server/data/` ni `storage/` n'est suivi.
5. **Décider du sort des anciens fichiers DJASSA** (`src/data/*MockData.ts`, `server/data/`) : vérifier si les données historiques doivent être migrées vers Supabase puis archivées hors du dépôt.

---

## 6. Limites des offres gratuites

- **Supabase (plan gratuit)** : quotas limités en stockage, bande passante et mise en pause possible après inactivité ; les sauvegardes automatisées complètes à la seconde près (PITR) nécessitent une offre payante — prévoir un export `pg_dump` manuel régulier.
- **Firebase Authentication (plan Spark gratuit)** : vérification d'identité, e-mail/mot de passe et réinitialisation inclus ; la vérification d'identité renforcée (MFA avancé / SMS) peut être limitée ou facturée selon le pays.
- **Protection DDoS volumétrique** : le rate limiting applicatif intégré protège contre la force brute et l'abus normal, mais ne remplace pas une protection réseau de périphérie en cas d'attaque volumétrique massive.
- **Stockage local disque** : `storage/security-store.json` est éphémère sur un hébergement sans volume persistant ; connectez Supabase pour conserver les journaux, sessions et blocages entre redémarrages.

---

## 7. Classement des points restants

- **CRITIQUE**
  - Configurer `ADMIN_PASSWORD`, `SESSION_SECRET` et `ALLOW_DEMO_AUTH=false` avant toute mise en production publique.
  - Connecter un vrai projet Supabase (et appliquer les migrations 001/002/003) pour ne plus dépendre du stockage disque local éphémère.
- **IMPORTANT**
  - Tester réellement les politiques RLS et Storage sur Supabase avec deux comptes distincts (tests T15 et T16).
  - Vérifier le contenu de `server/data/` avant tout push GitHub (déjà ignoré par `.gitignore`, mais à confirmer manuellement).
  - Mettre `TRUST_PROXY=1` uniquement lorsque le serveur est réellement placé derrière un proxy inverse unique (ex: Cloud Run).
- **SECONDAIRE**
  - Unifier à terme le nommage visuel/interne entre `KING YVAN / Klipora` et `DJASSA` une fois la cible produit définitive confirmée.
  - Brancher `defaultMemoryRateLimitStore` sur `checkSharedRateLimitInSupabase` si plusieurs instances serveur tournent simultanément en production.
