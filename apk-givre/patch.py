#!/usr/bin/env python3
"""Adapte le projet Android généré par « npx cap add android » aux besoins de Givre.
Variables d'environnement : GIVRE_VERSION (ex. 1.7), GIVRE_CODE (ex. 10700), KS_FILE, KS_PASS."""
import os, re, shutil, glob, sys

A = "android/app"
MAIN = f"{A}/src/main"
v, code = os.environ.get("GIVRE_VERSION", "0.0"), os.environ.get("GIVRE_CODE", "1")

def sub(path, pat, rep, count=1, flags=0):
    s = open(path, encoding="utf-8").read()
    n = len(re.findall(pat, s, flags))
    if not n: sys.exit(f"Motif introuvable dans {path} : {pat}")
    open(path, "w", encoding="utf-8").write(re.sub(pat, rep, s, count=count, flags=flags))

# 1. Code Java propre à Givre (coffre à jetons, impression, enregistrement de fichiers)
dst = f"{MAIN}/java/fr/givre/app"
os.makedirs(dst, exist_ok=True)
for f in glob.glob("native/java/*.java"): shutil.copy(f, dst)

# 2. Icônes
shutil.copytree("native/res", f"{MAIN}/res", dirs_exist_ok=True)

# 3. Manifeste : pas de sauvegarde Android des données, caméra, retour de connexion fr.givre.app://oauth
m = f"{MAIN}/AndroidManifest.xml"
sub(m, r'android:allowBackup="true"', 'android:allowBackup="false"\n        android:fullBackupContent="false"')
sub(m, r'(\s*)</activity>', r'''
            <!-- Retour de la connexion au stockage en ligne : fr.givre.app://oauth -->
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="fr.givre.app" android:host="oauth" />
            </intent-filter>
\1</activity>''')
sub(m, r'(<uses-permission android:name="android.permission.INTERNET" />)', r'''\1
    <uses-permission android:name="android.permission.CAMERA" />
    <uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />
    <uses-feature android:name="android.hardware.camera" android:required="false" />''')

# 4. Version et signature (clé fournie par le secret GitHub, jamais dans le dépôt)
g = f"{A}/build.gradle"
sub(g, r'versionCode \d+', f'versionCode {int(code)}')
sub(g, r'versionName "[^"]*"', f'versionName "{v}"')
sub(g, r'minifyEnabled true', 'minifyEnabled false')
sub(g, r'(\n    buildTypes \{)', r'''
    signingConfigs {
        release {
            storeFile file(System.getenv("KS_FILE") ?: "absent.keystore")
            storePassword System.getenv("KS_PASS")
            keyAlias "givre"
            keyPassword System.getenv("KS_PASS")
        }
    }\1''')
sub(g, r'(release \{\s*\n\s*minifyEnabled false)', r'\1\n            signingConfig signingConfigs.release')
print("Projet Android adapté :", v, code)
