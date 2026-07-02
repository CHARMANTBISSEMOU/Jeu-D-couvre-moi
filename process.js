const fs = require('fs');
const text = fs.readFileSync('extracted.txt', 'utf8');

const lines = text.split('\n');
const questions = [];
const seen = new Set();

let id = 1;

for (let line of lines) {
    line = line.trim();
    if (!line) continue;
    
    // Check if line starts with a number and a dot
    const match = line.match(/^\d+\.\s*(.*)/);
    if (match) {
        let qText = match[1].trim();
        
        // Remove "(variante X)?" completely or replace with "?"
        qText = qText.replace(/\s*\(variante\s+\d+\)\s*\?/gi, '?');
        
        // Normalize to check for redundancy
        const normalized = qText.toLowerCase().replace(/[^a-z0-9àéèêçîôûï]/gi, '');
        
        if (!seen.has(normalized)) {
            seen.add(normalized);
            questions.push({ id: id++, question: qText });
        } else {
            console.log("Redondance ignorée :", qText);
        }
    }
}

fs.writeFileSync('questions.json', JSON.stringify(questions, null, 2));
console.log(`\n=> Sauvegardé ${questions.length} questions uniques dans questions.json.`);
