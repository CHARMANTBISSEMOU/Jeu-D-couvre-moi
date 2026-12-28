# Découvre-moi — hébergement Cloudflare Workers

Adaptation de la version WebSocket du jeu. Le navigateur ouvre une connexion temps réel sur /ws. Le Durable Object GameHub conserve joueurs, demandes, défis, questions et parties dans une base SQLite indépendante de l’ancien serveur. La version initiale ne reprend que les questions du dépôt, aucun compte ni aucune partie ancienne.

## Déploiement sur Workers Free

1. Se connecter au compte Cloudflare du propriétaire et confirmer le plan Workers Free.
2. Dans la racine de ce dossier : npm ci, puis npm test.
3. Configurer le secret ADMIN_PASSWORD avec un mot de passe aléatoire d’au moins 16 caractères, fourni confidentiellement au propriétaire (jamais dans le dépôt, le chat ou les arguments d'une commande). ADMIN_NAME vaut Charles. Lors de la première connexion correcte, le compte administrateur est créé et le mot de passe est stocké uniquement sous forme de condensat salé. Ne pas réutiliser un ancien mot de passe public.
4. Déployer avec npm run deploy. Ne pas activer Workers Paid ni de facturation. Vérifier la connexion sur l’adresse HTTPS retournée et réaliser le parcours à deux comptes.
5. Le secret initial ne change pas un compte administrateur déjà créé ; changer le mot de passe dans le panneau Admin avec le mot de passe actuel. Garder les sauvegardes et accès au projet sous contrôle du propriétaire.

Le fichier de configuration ne déploie que public/index.html et le Worker. Aucune copie du db.json historique n’est servie. Les données privées d’un joueur ne sont visibles que par ses parties ; les administrateurs voient les demandes, les noms et l’état des parties, pas les réponses privées ni les condensats de mot de passe. Les comptes sont approuvés par l’administrateur et les défis doivent être acceptés par leur destinataire.

## Données précédentes

Aucun historique de Clever Cloud ne doit être considéré comme récupéré sans un export vérifié du serveur précédent. Ne pas recopier db.json depuis GitHub : il ne constitue pas une sauvegarde fiable et peut contenir des mots de passe en clair. Préparer une importation privée séparée si un export officiel est disponible (validation des champs, rotation des mots de passe, protection des réponses), sans effacer le nouveau serveur. En l’absence de cet export, la nouvelle instance démarre avec des comptes vierges.

## Test local

`npm test` lance un Worker local avec un secret et des comptes fictifs et vérifie le parcours de défi, les contrôles d'accès, les actions de jeu et la persistance après redémarrage. Les notifications Expo distantes ne sont pas appelées par les tests.


## Banque de questions pour couples établis

La banque active comprend 300 questions originales réparties en 15 thèmes. Lors de la mise à jour, les 129 questions standard historiques encore inchangées sont archivées côté serveur, pas détruites. Les questions ajoutées ou modifiées par un administrateur, les comptes et les parties en cours sont conservés. La migration est transactionnelle et ne s’exécute qu’une fois. Les identifiants des nouvelles questions sont indépendants des numéros choisis pendant la partie.

La sélection est locale au serveur : elle évite les répétitions dans une partie et, tant que des questions restent inédites, entre les parties des mêmes partenaires ; elle varie les thèmes abordés. Elle ne fait appel à aucun modèle d’IA externe, ne transmet aucune réponse et n’ajoute aucun coût. Le nombre actif est visible dans le lobby et l’administration.


## Connexion persistante

La connexion Web utilise une session opaque de 256 bits, stockée côté serveur sous forme de condensat et côté navigateur dans un cookie __Host- Secure, HttpOnly et SameSite=Strict. Pas de mot de passe dans le stockage local du navigateur. La session expire après 90 jours sans renouvellement ; chaque ouverture en ligne la renouvelle. WebSocket rétablit le compte et les informations de partie à partir de cette session. La déconnexion révoque la session du navigateur et de ses onglets, pas celles des autres appareils. Le changement ou la réinitialisation du mot de passe et la suppression du compte révoquent les anciennes sessions concernées. Les clients WebSocket historiques conservent leur procédure de connexion par identifiants.

## Codes des joueurs

Lors de l’approbation, de la création directe ou de la réinitialisation d’un joueur, le serveur génère un code aléatoire de quatre chiffres, zéros initiaux compris. Le panneau Admin affiche le code une seule fois dans une fenêtre avec un bouton Copier. Les comptes existants gardent leurs anciens identifiants jusqu’à une réinitialisation explicite. La réinitialisation révoque les sessions du joueur. Les codes sont stockés sous forme de condensat salé ; le nombre d'essais est limité par adresse IP et par compte, avec une limite supplémentaire sur les codes courts. Le compte administrateur conserve son mot de passe séparé (minimum dix caractères pour les changements). Un code court est moins robuste qu’un mot de passe long : ne pas le partager publiquement.
