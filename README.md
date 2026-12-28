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

## Évaluation, jokers et Vieux Sage (restauration Version-2.1-Clean)

La note sur cinq est privée, stockée séparément de l’état partagé et exclue des messages administratifs. Le commentaire facultatif est visible par les deux joueurs. Demander des précisions ou signaler une réponse hors sujet renvoie à la question avec le commentaire. Chaque joueur dispose d'un joker Miroir (la même question revient à celui qui l'a choisie) et d'une Esquive (question passée) par partie. Les parties précédemment ouvertes reçoivent ces valeurs par défaut sans perdre leur état.

Le Vieux Sage utilise Workers AI (Gemma 4 26B), sur l’offre gratuite, avec un plafond supplémentaire de 100 analyses par jour sur cette instance et 60 par évaluateur. Voir https://developers.cloudflare.com/workers-ai/platform/pricing/. Aucun appel sans l'accord explicite des deux joueurs pour le fournisseur choisi. Depuis la version 2 de l’accord IA, les deux joueurs doivent confirmer de nouveau l’envoi de leurs noms de jeu, de la question, de la réponse, de la note sur cinq et du commentaire facultatif. Ces données servent uniquement à l’analyse de l’échange courant ; l’historique n’est pas envoyé. La note exacte reste privée dans l’interface et le commentaire partagé est invité à ne pas la révéler. Le Vieux Sage distingue les rôles et présente son commentaire au-dessus du choix de la prochaine question, sur fond bleu nuit étoilé avec un voyant d’état. Si l'IA est indisponible ou le quota épuisé, le jeu continue. Groq peut être utilisé en configuration alternative avec un modèle et un secret côté serveur (GROQ_MODEL, GROQ_API_KEY ou GROQ_KEY_1..3), sans clé dans le client.

## Banque pratique V2

300 questions réécrites (15 thèmes de 20), centrées sur les situations du quotidien, les choix, les habitudes, les souvenirs, les finances en FCFA et les projets du couple. Une migration archive les 300 questions V1 encore inchangées, conserve les personnalisations et ne modifie pas la question courante embarquée dans une partie. Les anciennes références d'historique sont conservées et les nouvelles questions ont une série d'ID distincte.
