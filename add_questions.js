const fs = require('fs');
const path = require('path');

const questionsFile = path.join(__dirname, 'questions.json');
let questions = JSON.parse(fs.readFileSync(questionsFile, 'utf8'));

// Get the highest ID
let maxId = 0;
questions.forEach(q => {
  if (q.id > maxId) maxId = q.id;
});

const newQuestions = [
  "Si tu devais choisir entre une vie remplie d'aventures imprévisibles mais instable, ou une vie routinière mais totalement sécurisante, que choisirais-tu ?",
  "Quel est le défaut chez un partenaire que tu penses pouvoir tolérer au début, mais qui finirait par détruire la relation à long terme ?",
  "Comment réagis-tu face à une personne qui te critique de manière constructive, mais maladroite ?",
  "Pour toi, qu'est-ce qui différencie une excellente amitié d'une relation amoureuse ?",
  "Crois-tu que l'amour inconditionnel existe, ou l'amour est-il toujours soumis à des conditions (respect, fidélité, etc.) ?",
  "Quelle est la chose la plus importante que tes relations passées (amicales ou amoureuses) t'ont apprise sur toi-même ?",
  "Si ton partenaire traversait une dépression profonde de plusieurs mois et s'isolait, comment réagirais-tu concrètement ?",
  "Quelle place accordes-tu à l'argent et au confort matériel dans la réussite d'un couple ?",
  "Penses-tu qu'il faille avoir les mêmes passions pour réussir son couple, ou que les différences enrichissent la relation ?",
  "Comment gères-tu ton espace personnel : as-tu besoin de beaucoup de moments seul(e) pour te ressourcer ?",
  "Si nous étions en désaccord profond sur un sujet de société, cela t'empêcherait-il de me voir comme un partenaire potentiel ?",
  "Quel est ton langage de l'amour principal (Paroles valorisantes, Temps de qualité, Cadeaux, Services rendus, Toucher physique) ?",
  "Si ton partenaire gagne trois fois ton salaire, comment te sentirais-tu vis-à-vis du partage des dépenses ?",
  "Quelle est la dispute typique que tu as souvent eue avec tes proches, et comment se termine-t-elle généralement ?",
  "Penses-tu qu'il faut tout se dire dans un couple, ou que certains jardins secrets sont nécessaires ?",
  "Si la famille de ton partenaire te détestait ouvertement, pourrais-tu quand même construire ta vie avec lui/elle ?",
  "Comment réagis-tu sous l'effet du stress intense ? T'isoles-tu ou as-tu besoin d'en parler immédiatement ?",
  "Si tu devais tout recommencer à zéro dans un nouveau pays avec ton partenaire, quelle serait ta plus grande peur ?",
  "Que penses-tu de l'idée de garder contact avec ses ex ?",
  "Quelle est ta vision de la répartition des tâches ménagères et mentales au quotidien ?",
  "Jusqu'où es-tu prêt(e) à faire des compromis sur tes ambitions professionnelles pour soutenir celles de ton partenaire ?",
  "Si tu découvrais un secret honteux (mais non dangereux) sur le passé de ton partenaire, est-ce que ça changerait ton regard sur lui/elle ?",
  "Quel rôle la spiritualité ou la religion joue-t-elle dans ta prise de décision quotidienne ?",
  "Si tu pouvais changer un trait de ton propre caractère pour être un meilleur partenaire, lequel choisirais-tu ?",
  "À quelle fréquence ressens-tu le besoin d'avoir des contacts physiques (câlins, bisous, tendresse) dans une journée normale ?",
  "Que signifie pour toi 'prendre soin de l'autre' quand il/elle est malade ?",
  "Si l'un de nous devait changer radicalement de mode de vie (ex: devenir végétalien, minimaliste), comment le vivrais-tu ?",
  "Penses-tu qu'il est possible de tomber amoureux de deux personnes en même temps ?",
  "Quelle est ta plus grande vulnérabilité que tu as du mal à avouer lors des premiers rendez-vous ?",
  "Si ton/ta partenaire prenait 20 kilos suite à un changement de vie, est-ce que cela impacterait ton attirance physique ?",
  "Comment imagines-tu vos vacances idéales : planification militaire pour tout visiter, ou improvisation totale sur la plage ?",
  "Penses-tu que la jalousie est une preuve d'amour ou un signe d'insécurité toxique ?",
  "Si nous étions invités à une soirée où tu ne connais personne, préférerais-tu rester collé(e) à moi ou aller explorer par toi-même ?",
  "Quelle est ta définition exacte de la 'fidélité' ?",
  "Si ton partenaire a un ami du sexe opposé dont il est très proche, comment gères-tu la situation ?",
  "Quel est le comportement qui, selon toi, est un 'tue-l'amour' absolu au quotidien ?",
  "Si nous traversons une crise grave, préfères-tu que l'on aille voir un conseiller de couple, ou que l'on règle ça uniquement entre nous ?",
  "De quoi es-tu le plus fier/fière dans ta vie jusqu'à présent ?",
  "Comment réagis-tu face à un partenaire qui pleure très facilement devant un film ou face à une contrariété ?",
  "Penses-tu que les réseaux sociaux sont dangereux pour la fidélité et l'intimité d'un couple ?",
  "Si ton partenaire te faisait une surprise grandiose mais devant un grand public, adorerais-tu ou détesterais-tu ?",
  "Combien de temps te faut-il généralement pour dire 'Je t'aime' et qu'est-ce que cela implique pour toi ?",
  "Si nous avions un enfant et que nous n'étions pas d'accord sur une punition, comment gérerions-nous la situation devant lui ?",
  "Quel est ton rapport à la sexualité : est-ce une priorité fondamentale ou un élément secondaire de la relation ?",
  "Si ton partenaire perdait soudainement son emploi et décidait de prendre une année sabbatique sans revenus, comment réagirais-tu ?",
  "Comment vois-tu la gestion des comptes bancaires : tout en commun, ou comptes séparés ?",
  "Quel est ton souvenir d'enfance qui influence le plus ta façon d'aimer aujourd'hui ?",
  "Si tu te rends compte que ton partenaire a menti sur un détail insignifiant, perds-tu immédiatement confiance en lui ?",
  "Quelle est la chose que tes amis ne supportent pas chez toi, mais qu'un partenaire devrait accepter ?",
  "Penses-tu qu'il faut se battre pour un amour qui s'essouffle, ou accepter qu'une relation ait une date de péremption ?"
];

newQuestions.forEach(qText => {
  maxId++;
  questions.push({ id: maxId, question: qText });
});

fs.writeFileSync(questionsFile, JSON.stringify(questions, null, 2));
console.log(`Added 50 questions. Total is now ${questions.length}`);
