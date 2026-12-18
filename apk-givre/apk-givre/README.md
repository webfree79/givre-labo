# Givre – application Android

Ce dossier construit l'APK de Givre à partir de la web app (`www/givre`), avec Capacitor.
Tout se fait sur GitHub (workflow `.github/workflows/givre-apk.yml`) : rien à installer sur un ordinateur.

- `capacitor.config.json` : identifiant `fr.givre.app`, nom « Givre ».
- `native/java` : coffre à jetons (Keystore Android), impression PDF et enregistrement dans Téléchargements.
- `native/res` : icônes.
- `patch.py` : adapte le projet Android généré (permissions, retour de connexion `fr.givre.app://oauth`,
  pas de sauvegarde Android des données, version, signature).

La clé de signature n'est **pas** dans le dépôt : elle est dans le secret GitHub `GIVRE_KEYSTORE`.
Garder une copie de cette clé en lieu sûr : sans elle, les futures versions ne pourront plus
s'installer par-dessus l'ancienne (il faudrait désinstaller, donc perdre les données non synchronisées).

Téléchargement de la dernière version :
https://github.com/webfree79/givre-labo/releases/latest/download/givre.apk
