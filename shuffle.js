const fs = require('fs');
const file = 'questions.json';

if (fs.existsSync(file)) {
  let db = JSON.parse(fs.readFileSync(file, 'utf8'));
  
  // Algorithme de mélange de Fisher-Yates
  for (let i = db.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [db[i], db[j]] = [db[j], db[i]];
  }

  // Réassignation des IDs pour qu'ils soient séquentiels
  db.forEach((q, index) => {
    q.id = index + 1;
  });

  fs.writeFileSync(file, JSON.stringify(db, null, 2));
  console.log('Les questions ont été mélangées et renumérotées avec succès.');
}
