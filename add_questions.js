const fs = require('fs');
const questionsFile = 'questions.json';

const newQuestions = [
  "Crois-tu qu'il soit possible d'aimer quelqu'un sans jamais le désirer physiquement ?",
  "Quelle est la vérité la plus dure que tu aies apprise sur l'amour ?",
  "As-tu déjà eu l'impression de perdre ton identité dans une relation ?",
  "Selon toi, est-il plus douloureux de quitter ou d'être quitté ?",
  "L'infidélité émotionnelle est-elle pire que l'infidélité physique ?",
  "Si l'amour était un choix conscient tous les matins, choisirais-tu toujours ton partenaire (ou ton dernier ex) ?",
  "Quelle part de ton passé amoureux caches-tu systématiquement lors d'une nouvelle rencontre ?",
  "Crois-tu que l'on puisse aimer deux personnes avec la même intensité en même temps ?",
  "Quel est le plus gros mensonge que tu t'es raconté pour rester avec quelqu'un ?",
  "La routine tue-t-elle l'amour ou le consolide-t-elle ?",
  "Penses-tu que l'âme sœur existe ou que l'amour n'est qu'une question de timing ?",
  "Jusqu'où es-tu prêt(e) à changer pour plaire à la personne que tu aimes ?",
  "À partir de quel moment considères-tu qu'une relation devient toxique ?",
  "As-tu déjà été amoureux(se) de l'idée de quelqu'un, plutôt que de la personne elle-même ?",
  "Quelle est ta plus grande vulnérabilité quand tu commences à t'attacher ?",
  "Préfères-tu vivre une passion destructrice et brève, ou un amour calme et éternel sans étincelles ?",
  "Pardonnerais-tu une trahison si tu savais avec certitude qu'elle ne se reproduirait jamais ?",
  "Penses-tu que l'amour inconditionnel existe vraiment dans les relations amoureuses ?",
  "As-tu déjà utilisé quelqu'un pour panser les blessures laissées par une autre personne ?",
  "Quelle est la chose la plus égoïste que tu aies faite par amour ?",
  "Le sexe est-il le reflet de la qualité d'une relation, ou est-ce totalement distinct pour toi ?",
  "Quelle est la différence entre 'faire l'amour' et 'baiser', selon ta propre définition ?",
  "As-tu déjà simulé le plaisir, physique ou émotionnel, juste pour rassurer l'autre ?",
  "Crois-tu que le désir puisse survivre à des années de cohabitation ?",
  "Quelle est ton opinion sur la monogamie sexuelle : est-ce naturel, forcé ou nécessaire ?",
  "As-tu déjà ressenti une connexion spirituelle avec quelqu'un uniquement à travers le sexe ?",
  "Est-ce qu'un(e) partenaire qui n'est pas à la hauteur au lit pourrait te faire douter de vos sentiments ?",
  "Quelle place accordes-tu aux fantasmes : doivent-ils être réalisés ou rester dans l'imaginaire ?",
  "As-tu déjà utilisé le sexe pour éviter une conversation difficile ou manipuler une situation ?",
  "Le désir que l'on te porte est-il plus important pour toi que le désir que tu ressens ?",
  "Penses-tu que la pornographie fausse nos attentes de la sexualité réelle ?",
  "As-tu déjà été surpris(e) par ce qui pouvait t'exciter chez l'autre (un détail inattendu) ?",
  "La connexion émotionnelle est-elle un prérequis indispensable pour que tu atteignes le sommet du plaisir ?",
  "À quel point tes complexes physiques t'empêchent-ils de lâcher prise dans l'intimité ?",
  "Selon toi, y a-t-il une limite entre l'exploration sexuelle et le non-respect de soi ?",
  "T'est-il déjà arrivé d'avoir peur de l'intensité de ton propre désir pour quelqu'un ?",
  "Considères-tu que l'alchimie sexuelle peut se construire, ou doit-elle être présente dès le départ ?",
  "Que réponds-tu si ton ou ta partenaire te demande d'ouvrir votre couple sexuellement ?",
  "Quel est le tabou sexuel que tu aimerais voir disparaître dans la société ?",
  "As-tu déjà ressenti de la solitude juste après avoir fait l'amour ?",
  "As-tu déjà saboté une relation parfaite simplement par peur de souffrir ?",
  "Si ton ou ta partenaire découvrait tes pensées les plus sombres, crois-tu qu'il ou elle resterait ?",
  "Est-ce que tu te sens intimement digne d'être aimé(e) inconditionnellement ?",
  "As-tu parfois l'impression de jouer un rôle dans tes relations pour être accepté(e) ?",
  "Penses-tu qu'une amitié sincère soit possible après avoir partagé une profonde intimité physique ?",
  "Quelle est la cicatrice émotionnelle qui influence encore secrètement tes choix amoureux aujourd'hui ?",
  "Si tu devais évaluer ta capacité à vraiment écouter l'autre sur 10, serais-tu honnête avec toi-même ?",
  "As-tu déjà eu le sentiment d'avoir laissé passer 'la bonne personne' ?",
  "Crois-tu que l'on puisse guérir complètement de notre premier vrai chagrin d'amour ?",
  "Si tu devais mourir demain, quelle vérité amoureuse voudrais-tu avouer, et à qui ?"
];

let db = [];
if (fs.existsSync(questionsFile)) {
  db = JSON.parse(fs.readFileSync(questionsFile, 'utf8'));
}

let startId = db.length > 0 ? db[db.length - 1].id + 1 : 1;

newQuestions.forEach(q => {
  db.push({ id: startId++, question: q });
});

fs.writeFileSync(questionsFile, JSON.stringify(db, null, 2));
console.log("Les 50 questions ont été ajoutées avec succès.");
