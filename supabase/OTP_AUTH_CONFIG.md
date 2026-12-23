# Configuration Supabase Auth — OTP 6 chiffres & Sécurité (KING 2.0)

Ce guide décrit les **réglages manuels à appliquer dans votre tableau de bord Supabase** afin d’activer pleinement l’authentification OTP à 6 chiffres (vérification d’e-mail + récupération de mot de passe), la durée de validité de 5 minutes, les limites d’envoi et la protection anti-bot.

---

## 1. Appliquer la migration SQL (préparation multi-instance)

Exécutez le fichier SQL suivant dans **Supabase Dashboard → SQL Editor** :

- `supabase/migrations/005_otp_guards_and_hardening.sql`

Cette migration crée la table `public.otp_rate_limits` avec **RLS activé et zéro politique publique** (accès strictement réservé à `service_role`) ainsi que la fonction de nettoyage `cleanup_expired_otp_rate_limits()`.

---

## 2. Configurer la durée de validité OTP (5 minutes)

Dans **Supabase Dashboard → Authentication → Providers → Email** :

- **Enable Email provider** : Activé.
- **Confirm email** : Activé (obligatoire avant toute connexion).
- **Secure email change** : Activé.
- **Email OTP Expiration** : **`300`** secondes (5 minutes exactes).
- **Email OTP Length** : **`6`** chiffres.
- **Minimum password length** : **`8`** caractères (ou plus).

> Note : Si « Email OTP Expiration » reste à sa valeur par défaut (3600 s), la validité Supabase côté e-mail sera plus longue que le garde-fou serveur (300 s). Réglez impérativement `300`.

---

## 3. Modifier les modèles d’e-mail (Templates) pour afficher le code OTP `{{ .Token }}`

Dans **Supabase Dashboard → Authentication → Email Templates** :

### A. Modèle « Confirm signup » (vérification d’adresse e-mail)

- **Subject** : `Votre code de vérification KING 2.0`
- **Body (HTML)** :

```html
<h2>Vérification de votre adresse e-mail</h2>
<p>Bonjour,</p>
<p>Voici votre code de vérification à usage unique :</p>
<p style="font-size: 28px; font-weight: bold; letter-spacing: 6px;">{{ .Token }}</p>
<p>Ce code est valable pendant <strong>5 minutes</strong>. Ne le partagez jamais.</p>
<p>Si vous n’êtes pas à l’origine de cette inscription, ignorez cet e-mail.</p>
```

### B. Modèle « Reset password » (récupération de mot de passe)

- **Subject** : `Code de réinitialisation de votre mot de passe — KING 2.0`
- **Body (HTML)** :

```html
<h2>Réinitialisation de votre mot de passe</h2>
<p>Bonjour,</p>
<p>Vous avez demandé la réinitialisation de votre mot de passe KING 2.0.</p>
<p>Saisissez ce code à 6 chiffres dans l’application :</p>
<p style="font-size: 28px; font-weight: bold; letter-spacing: 6px;">{{ .Token }}</p>
<p>Ce code expire dans <strong>5 minutes</strong> et ne peut être utilisé qu’une seule fois.</p>
<p>Si vous n’êtes pas à l’origine de cette demande, ignorez simplement ce message.</p>
```

---

## 4. Configurer les limites de débit (Rate Limits)

Dans **Supabase Dashboard → Authentication → Rate Limits** :

- **Email sent per hour** : définissez une limite adaptée à votre SMTP (par exemple `30` à `100` en production).
- **OTP verification requests** : laissez activé (renforcé côté Express à **5 tentatives max par code** et **20 / 15 min par IP**).
- **Minimum interval per user** : **`60`** secondes (cohérent avec le délai serveur KING 2.0 de 60 s).

---

## 5. Configurer un vrai fournisseur SMTP (indispensable en production)

Le SMTP intégré de Supabase est très limité (quelques e-mails/heure, uniquement pour les tests).  
Dans **Supabase Dashboard → Project Settings → Authentication → SMTP Settings** :

- Activez **Enable Custom SMTP**.
- Renseignez un fournisseur fiable (Resend, Brevo, Postmark, SendGrid ou Amazon SES).
- Configurez les enregistrements DNS de votre domaine expéditeur (**SPF**, **DKIM**, **DMARC**) pour éviter le dossier Spam.

---

## 6. URL de redirection autorisées (Site URL & Redirect URLs)

Dans **Supabase Dashboard → Authentication → URL Configuration** :

- **Site URL** : votre URL de production (HTTPS).
- **Redirect URLs** : ajoutez l’ensemble des origines valides de votre application (développement, prévisualisation et production), chacune terminée par `/**`.

---

## 7. Variables d’environnement (serveur & client)

Dans votre environnement de déploiement (ne jamais commiter de secrets dans Git) :

```env
# Obligatoires pour la vérification OTP & les sessions Supabase côté serveur
VITE_SUPABASE_URL=https://VOTRE_PROJET.supabase.co
VITE_SUPABASE_ANON_KEY=votre_cle_publique_anon
SUPABASE_URL=https://VOTRE_PROJET.supabase.co
SUPABASE_SERVICE_ROLE_KEY=votre_cle_service_role_privee

# Optionnel : Cloudflare Turnstile (protection anti-bot serveur)
VITE_TURNSTILE_SITE_KEY=votre_site_key_publique_turnstile
TURNSTILE_SECRET_KEY=votre_secret_key_privee_turnstile

# Proxy inverse (activez uniquement derrière un reverse proxy maîtrisé)
TRUST_PROXY=false
```

> **Important (Turnstile)** : lorsque `TURNSTILE_SECRET_KEY` est configuré, le jeton Turnstile est vérifié **côté serveur Express** avant les appels OTP (`POST /api/auth/forgot-password` et `POST /api/auth/otp/request-guard`).  
> Ne réactivez pas la vérification Captcha directe côté Supabase Auth en parallèle sur le même jeton, car un jeton Turnstile est à **usage unique**.

---

## 8. Politique de sécurité active dans KING 2.0

| Règle | Valeur |
| --- | --- |
| Longueur du code OTP | 6 chiffres (généré par Supabase Auth uniquement) |
| Durée de validité | 5 minutes (`300` s) |
| Usage unique | Oui (invalidation immédiate après validation) |
| Délai avant renvoi | 60 secondes (côté serveur persistant + compte à rebours client) |
| Envois max par e-mail | 3 envois / 15 minutes |
| Envois max par IP | 5 envois / 15 minutes |
| Tentatives max par code | 5 erreurs (invalidation du code à la 5e) |
| Vérifications max par IP | 20 / 15 minutes |
| Cloisonnement des usages | `signup` et `recovery` strictement séparés |
| Stockage des codes/mots de passe | Jamais en clair, jamais journalisés, jamais renvoyés en réponse API |
| « Se souvenir de moi » | `localStorage` + cookie persistant (30 j client / 24 h admin max) si coché ; `sessionStorage` + cookie de session (12 h / 8 h) sinon |
