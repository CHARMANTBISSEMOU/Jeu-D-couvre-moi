# Découvre-moi

Application web temps réel de découverte à deux.

## Prérequis
- Node.js (v18+)
- npm

## Lancement en local
1. Installez les dépendances :
   ```bash
   npm install
   ```
2. Lancez le serveur :
   ```bash
   npm start
   ```
3. Ouvrez votre navigateur sur `http://localhost:8080`.

## Déploiement sur Clever Cloud

Cette application utilise Node.js, Express et les WebSockets. L'état des comptes est sauvegardé dans un fichier local `db.json` et les questions dans `questions.json`.
Cependant, sur Clever Cloud, le système de fichiers de l'instance Node.js est **éphémère** et réinitialisé à chaque redéploiement ou redémarrage de l'instance. 
Pour que les données soient conservées, vous DEVEZ configurer un **FS Bucket** gratuit.

### Étapes de déploiement

1. **Création de l'application :**
   - Sur la console Clever Cloud, créez une nouvelle application de type **Node.js**.
   - Liez cette application à votre dépôt Git contenant le code (GitHub, GitLab ou via Clever Cloud Git).
   - Ne la démarrez pas tout de suite si possible.

2. **Création du FS Bucket :**
   - Dans le menu **Add-ons** de Clever Cloud, ajoutez un **FS Bucket**.
   - Notez le nom de l'hôte (Host) fourni par le FS Bucket (ressemble à `bucket-xxx-fsbucket.services.clever-cloud.com`).

3. **Liaison du FS Bucket à l'application Node.js :**
   - Allez dans les **Environment Variables** de votre application Node.js.
   - Ajoutez la variable suivante pour monter le dossier du bucket sur le répertoire de l'application :
     ```
     CC_FS_BUCKET = /db:bucket-xxx-fsbucket.services.clever-cloud.com
     ```
     *(Remplacez `bucket-xxx...` par votre véritable adresse d'hôte FS Bucket)*
   - Cela créera un dossier `/db` persistant à la racine de votre application.

4. **Modification du chemin de sauvegarde (Optionnel) :**
   Dans l'état actuel, le code lit et écrit `db.json` et `questions.json` à la racine `__dirname`. 
   Si vous utilisez un FS Bucket monté sur un dossier (ex: `/app/data` ou via la racine `/`), assurez-vous que les chemins dans `server.js` pointent bien vers ce dossier partagé.
   *Exemple (si le FS Bucket est monté sur `/app/storage`) :*
   ```javascript
   const DB_FILE = path.join('/app/storage', 'db.json');
   const QUESTIONS_FILE = path.join('/app/storage', 'questions.json');
   ```
   **Important :** Si vous ne modifiez pas les chemins dans le code, la configuration la plus simple est de monter le FS Bucket directement sur le dossier de l'application, ce qui remplacera les fichiers existants. Il est plutôt recommandé de créer un dossier `data` spécifique pour le montage.

5. **Lancement :**
   - Clever Cloud détectera `npm start` dans votre `package.json` et exécutera `node server.js` automatiquement sur le bon port (`process.env.PORT`).

## Identifiants Admin par défaut
Lors du premier lancement, un compte administrateur est automatiquement créé avec :
- **Prénom :** Charles
- **Mot de passe :** Audrey

Connectez-vous avec ces identifiants pour accéder au panneau d'administration, approuver de nouveaux joueurs et gérer les parties.
