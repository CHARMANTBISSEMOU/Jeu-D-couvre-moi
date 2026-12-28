# Découvre-moi — hébergement Cloudflare Workers

Adaptation de la version WebSocket du jeu. Le navigateur ouvre une connexion temps réel sur /ws. Le Durable Object GameHub conserve joueurs, demandes, défis, questions et parties dans une base SQLite indépendante de l’ancien serveur. La version initiale ne reprend que les questions du dépôt, aucun compte ni aucune partie ancienne.

## Déploiement sur Workers Free

1. Se connecter au compte Cloudflare du propriétaire et confirmer le plan Workers Free.
2. Dans la racine de ce dossier : npm ci, puis npm test.
3. Configurer le secret ADMIN_PASSWORD avec un mot de passe aléatoire d’au moins 16 caractères, fourni confidentiellement au propriétaire (jamais dans le dépôt, le chat ou les arguments d'une commande). ADMIN_NAME vaut Charles. Lors de la première connexion correcte, le compte administrateur est créé et le mot de passe est stocké uniquement sous forme de condensat salé. Ne pas réutiliser un ancien mot de passe public.
4. Déployer avec npm run deploy. Ne pas activer Workers Paid ni de facturation. Vérifier la connexion sur l’adresse HTTPS retournée et réaliser le parcours à deux comptes.
5. Le secret initial ne change pas un compte administrateur déjà créé ; sa rotation nécessite une procédure de récupération dédiée. Garder les sauvegardes et accès au projet sous contrôle du propriétaire.

Le fichier de configuration ne déploie que public/index.html et le Worker. Aucune copie du db.json historique n’est servie. Les données privées d’un joueur ne sont visibles que par ses parties ; les administrateurs voient les demandes, les noms et l’état des parties, pas les réponses privées ni les condensats de mot de passe. Les comptes sont approuvés par l’administrateur et les défis doivent être acceptés par leur destinataire.

## Données précédentes

Aucun historique de Clever Cloud ne doit être considéré comme récupéré sans un export vérifié du serveur précédent. Ne pas recopier db.json depuis GitHub : il ne constitue pas une sauvegarde fiable et peut contenir des mots de passe en clair. Préparer une importation privée séparée si un export officiel est disponible (validation des champs, rotation des mots de passe, protection des réponses), sans effacer le nouveau serveur. En l’absence de cet export, la nouvelle instance démarre avec des comptes vierges.

## Test local

`npm test` lance un Worker local avec un secret et des comptes fictifs et vérifie le parcours de défi, les contrôles d'accès, les actions de jeu et la persistance après redémarrage. Les notifications Expo distantes ne sont pas appelées par les tests.
