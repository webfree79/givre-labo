# Givre Labo

Outil de test qui valide, **avant le développement de Givre**, la synchronisation familiale avec pCloud :

- la **sonde pCloud** vérifie connexion, écriture et relecture avec ton vrai compte, dans l'APK (T1) et dans la web app (T2) ;
- un **mini-inventaire** avec la vraie synchronisation (journal par appareil, corbeille, instantanés, restauration) permet de dérouler les tests familiaux F1 à F5, T3, T7 et T8 sur deux téléphones.

Le même code sert à la web app (dossier `www`) et à l'APK (projet `android`, généré par Capacitor 9).

---

## 1. Mettre le code sur GitHub (10 min, une seule fois)

GitHub sert uniquement à **compiler l'APK** et à **distribuer la web app**. Aucune donnée du foyer n'y est stockée.

1. Crée un compte sur github.com si besoin, puis un dépôt **public** nommé `givre-labo` (bouton « New »).
   Le dépôt doit être public pour que GitHub Pages soit gratuit. Il ne contient aucun secret.
2. Envoie le contenu de ce dossier dans le dépôt, **y compris le dossier caché `.github`** :
   - avec git, depuis ce dossier :
     ```
     git init -b main
     git add .
     git commit -m "Givre Labo"
     git remote add origin https://github.com/TON-PSEUDO/givre-labo.git
     git push -u origin main
     ```
   - ou par le site : « Add file › Upload files », puis glisse tout le contenu du dossier.
     Vérifie ensuite que `.github/workflows` est bien présent (certains systèmes masquent ce dossier).
3. Dans le dépôt : **Settings › Pages › Source : GitHub Actions**.

## 2. Déclarer l'application chez pCloud (5 min, gratuit)

1. Va sur <https://docs.pcloud.com>, connecte-toi avec ton compte pCloud, puis ouvre **My applications › New app**.
2. Nom : `Givre Labo`.
3. Accès : choisis **l'accès au dossier privé de l'application** (le plus restreint).
   Si l'étape « Dossier Givre-Labo » de la sonde échoue, repasse en accès complet et note-le : c'est l'un des points que T1 doit établir.
4. Adresse de redirection (Redirect URI), en remplaçant TON-PSEUDO par ton pseudo GitHub **en minuscules** :
   `https://ton-pseudo.github.io/givre-labo/oauth.html`
5. Copie le **Client ID**. Il est public par nature, car il apparaît dans l'adresse de connexion : ce n'est pas un secret.
   **Ne copie jamais le « Client secret »** : Givre ne s'en sert pas.

Dans GitHub : **Settings › Secrets and variables › Actions › onglet Variables › New repository variable**
- Nom : `PCLOUD_CLIENT_ID`, valeur : le Client ID.

Puis **Actions**, et lance à nouveau les deux workflows (« Run workflow »). Compte environ 5 minutes pour l'APK.

## 3. Installer

**Web app (T2)** : sur le téléphone, ouvre `https://ton-pseudo.github.io/givre-labo/` dans Chrome, puis menu ⋮ › « Ajouter à l'écran d'accueil ».

**APK (T1 et tests familiaux)** : sur le téléphone, connecté à GitHub :
**Actions › Compiler l'APK Android › dernière exécution réussie › Artifacts › givre-labo-apk**.
Le téléchargement est un zip : ouvre-le, puis touche `app-debug.apk`. Android demande d'autoriser l'installation depuis cette source. Play Protect peut afficher un avertissement, normal pour une appli hors Play Store.

Chaque nouvelle version s'installe par-dessus la précédente sans perdre les données, car la clé de signature du Labo est fixe.

## 4. Dérouler les tests

Sur chaque appareil : **Réglages › nom de l'appareil** (ex. « Téléphone de Marie »), puis **Se connecter à pCloud**.

| N° | Comment faire dans Givre Labo |
|---|---|
| T1 | Dans l'APK : onglet **Sonde › Lancer la sonde**. Attendu : verdict vert, serveur `eapi.pcloud.com (Europe)`. « Copier le rapport » pour le coller dans le document d'étude. |
| T2 | Même chose dans la web app (Chrome). Note le résultat tel quel, réussite ou échec. |
| F1 | A ajoute « Frites » × 3. B ouvre l'appli (ou Synchro › Synchroniser) : Frites = 3. |
| F2 | B touche − sur Frites. A ouvre l'appli : Frites = 2. |
| F3 | À la même minute : A touche −, B touche −. A renomme le produit, B change son lieu. Synchroniser A, B, puis A. Attendu : quantité −2, nouveau nom **et** nouveau lieu. |
| F4 | Mode avion sur A et B. A fait 3 changements, B en fait 2 (la pastille indique « Hors ligne · n en attente »). On réactive le réseau : tout se retrouve partout. |
| T3 | Synchro › Synchroniser 5 fois de suite. Puis **Exporter** et **Importer** deux fois le même fichier : « 0 nouveau mouvement », stock inchangé. |
| T7 | A : toucher le produit › Mettre à la corbeille. B : onglet Corbeille › Restaurer. A le retrouve. |
| T8 | Synchro › **Créer un instantané**, faire des changements, puis Restaurer cet instantané. Les autres appareils suivent à leur synchro. |
| F5 | Sur un 3e appareil (ou Réglages › **Réinitialiser cette installation**, ou désinstaller puis réinstaller) : connexion, puis synchro. Inventaire complet, corbeille comprise, nouvel identifiant d'installation. |

## 5. Ce qui est garanti, et comment

| Exigence | Où dans le code |
|---|---|
| Identifiant unique par installation | `crypto.randomUUID()` au premier lancement (`app.js`, `freshState`) |
| Pas de doublon de mouvements | identifiant de mouvement `installation:numéro` + `absorb()` qui ignore les identifiants connus (`sync.js`) ; le compteur ne repart jamais en arrière |
| Ordre fiable malgré des horloges décalées | horodatage hybride `tick` / `observe` (`sync.js`) |
| Sorties simultanées additionnées | les quantités sont des mouvements `mv` (+n / −n), jamais un total écrasé |
| Aucun écrasement entre téléphones | chaque appareil n'écrit que `Givre-Labo/appareils/<son identifiant>.json` |
| Suppression logique | mouvements `del` / `undel`, onglet Corbeille ; rien n'est effacé |
| Sauvegardes indépendantes de pCloud | `Givre-Labo/sauvegardes/AAAA-MM-JJ.json` (le dernier état de chaque jour, figé ensuite) + instantanés manuels + export local |
| Restauration sans perte | `diffToTarget` ajoute des mouvements de correction ; un instantané « avant-restauration » est créé d'abord |
| Jeton protégé sur Android | `TokenVaultPlugin.java` : AES-256-GCM avec une clé du Keystore Android, non exportable ; `allowBackup="false"` |
| Aucun secret dans le code | flux OAuth « token » de pCloud : seul le Client ID (public) est utilisé ; le jeton ne transite qu'après le `#`, jamais envoyé au serveur de la page |

Tests automatiques du moteur (les mêmes scénarios, simulés) : `npm test`. Ils sont aussi lancés à chaque compilation de l'APK.

## 6. Limites assumées du Labo

- Les données locales sont dans le stockage de la WebView. La vraie appli utilisera IndexedDB, plus robuste.
- Pas encore de purge automatique des anciens instantanés (30 jours puis 1 par mois dans Givre).
- La clé de signature du Labo (`android/app/labo.keystore`, mot de passe dans `build.gradle`) est publique. Elle ne protège rien et sert seulement à installer les mises à jour par-dessus. Givre utilisera une clé privée, gardée dans les secrets GitHub.
- Dans la web app, le jeton est gardé dans le stockage du navigateur, sans chiffrement. C'est indiqué dans Réglages.
- Pour retirer l'accès : Réglages › Se déconnecter, et dans pCloud, Paramètres › Applications autorisées.
