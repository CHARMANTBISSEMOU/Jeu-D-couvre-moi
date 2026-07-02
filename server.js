const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const fetch = require('node-fetch');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const DB_FILE = path.join(__dirname, 'db.json');
const QUESTIONS_FILE = path.join(__dirname, 'questions.json');

app.use(express.static(__dirname));

let db = {
  users: [
    { name: 'Charles', password: 'Audrey', isAdmin: true },
    { name: 'Grâce', password: 'Josiane', phone: '+237676186471', isAdmin: false }
  ],
  pendingRequests: [],
  challenges: [],
  games: {},
  aiErrors: [],
  playedQuestions: {}
};
let questions = [];
let clients = new Map();

// GROQ API Config
const GROQ_KEYS = [
  process.env.GROQ_KEY_1 || "VOTRE_CLE_GROQ_1",
  process.env.GROQ_KEY_2 || "VOTRE_CLE_GROQ_2",
  process.env.GROQ_KEY_3 || "VOTRE_CLE_GROQ_3"
];
let currentGroqKeyIndex = 0;

async function callGroqAPI(messages, maxTokens = 150) {
  for (let i = 0; i < GROQ_KEYS.length; i++) {
    const key = GROQ_KEYS[currentGroqKeyIndex];
    try {
      const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${key}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: "llama-3.1-8b-instant", // Nouveau modèle Llama 3.1
          messages: messages,
          max_tokens: maxTokens,
          temperature: 0.7
        })
      });
      if (response.ok) {
        const data = await response.json();
        return data.choices[0].message.content.trim();
      } else {
        const errText = await response.text();
        console.warn(`Groq API error on key ${currentGroqKeyIndex}:`, response.status, errText);
        db.aiErrors.push(`Status: ${response.status} - ${errText.substring(0, 150)}`);
        currentGroqKeyIndex = (currentGroqKeyIndex + 1) % GROQ_KEYS.length;
      }
    } catch (e) {
      console.warn(`Groq fetch error on key index ${currentGroqKeyIndex}`, e.message);
      db.aiErrors.push(`Catch: ${e.message}`);
      currentGroqKeyIndex = (currentGroqKeyIndex + 1) % GROQ_KEYS.length;
    }
  }
  return "L'univers est silencieux pour le moment, mais votre connexion est bien réelle.";
}

function loadDB() {
  if (fs.existsSync(DB_FILE)) {
    try {
      const loadedDb = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      db = { ...db, ...loadedDb };
      if (!db.challenges) db.challenges = [];
      if (!db.games) db.games = {};
      if (!db.playedQuestions) db.playedQuestions = {};
      
      const charles = db.users.find(u => u.name === 'Charles');
      if (!charles) {
        db.users.push({ name: 'Charles', password: 'Audrey', isAdmin: true });
      } else {
        charles.isAdmin = true;
      }

      const grace = db.users.find(u => u.name === 'Grâce' || u.name === 'Grace');
      if (!grace) {
        db.users.push({ name: 'Grâce', password: 'Josiane', phone: '+237676186471', isAdmin: false });
        db.users.push({ name: 'Grace', password: 'Josiane', phone: '+237676186471', isAdmin: false });
      }
    } catch (e) {
      console.error('Error reading db.json, using default', e);
    }
  }
}

function saveDB() {
  fs.writeFile(DB_FILE, JSON.stringify(db, null, 2), (err) => {
    if (err) console.error("Error saving DB:", err);
  });
}

function loadQuestions() {
  if (fs.existsSync(QUESTIONS_FILE)) {
    try {
      questions = JSON.parse(fs.readFileSync(QUESTIONS_FILE, 'utf8'));
    } catch(e) {
      console.error('Error reading questions.json', e);
    }
  }
}

function saveQuestions() {
  fs.writeFile(QUESTIONS_FILE, JSON.stringify(questions, null, 2), (err) => {
    if (err) console.error("Error saving Questions:", err);
  });
}

function generatePassword() {
  return crypto.randomBytes(4).toString('hex');
}

function generateId() {
  return crypto.randomBytes(8).toString('hex');
}

loadDB();
loadQuestions();

async function sendPushNotification(targetName, title, body) {
  const user = db.users.find(u => u.name === targetName);
  if (user && user.expoPushToken) {
    try {
      await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers: { 'Accept': 'application/json', 'Accept-encoding': 'gzip, deflate', 'Content-Type': 'application/json' },
        body: JSON.stringify({ to: user.expoPushToken, sound: 'default', title, body }),
      });
    } catch (err) {}
  }
}

function broadcastToAdmins(msgObj) {
  const msg = JSON.stringify(msgObj);
  for (const [clientWs, clientData] of clients.entries()) {
    if (clientData.isAdmin && clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(msg);
    }
  }
}

function sendToUser(name, msgObj) {
  const msg = JSON.stringify(msgObj);
  for (const [clientWs, clientData] of clients.entries()) {
    if (clientData.name === name && clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(msg);
    }
  }
}

function broadcastLobby() {
  const players = db.users.map(u => {
    let isOnline = false;
    for (const [_, clientData] of clients.entries()) {
      if (clientData.name === u.name) isOnline = true;
    }
    let status = 'available';
    for (const gameId in db.games) {
      const g = db.games[gameId];
      if ((g.playerX === u.name || g.playerY === u.name) && g.phase !== 'ended') {
        status = 'in_game';
      }
    }
    return { name: u.name, isOnline, status };
  });

  const msg = JSON.stringify({ type: 'lobby_update', players });
  for (const [clientWs, _] of clients.entries()) {
    if (clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(msg);
    }
  }
}

function broadcastAdminUpdate() {
  broadcastToAdmins({
    type: 'admin_update',
    pendingRequests: db.pendingRequests,
    users: db.users,
    games: Object.values(db.games),
    questions: questions
  });
}

function sendUserData(name) {
  const userChallenges = db.challenges.filter(c => c.target === name || c.challenger === name);
  const userGames = Object.values(db.games).filter(g => (g.playerX === name || g.playerY === name) && g.phase !== 'ended');
  sendToUser(name, { type: 'user_data', challenges: userChallenges, games: userGames });
}

function updateGameState(game) {
  saveDB();
  const stateMsg = { type: 'game_state', state: game };
  sendToUser(game.playerX, stateMsg);
  sendToUser(game.playerY, stateMsg);
  broadcastLobby();
  broadcastAdminUpdate();
}

wss.on('connection', (ws) => {
  ws.on('message', async (message) => {
    let data;
    try { data = JSON.parse(message); } catch (e) { return; }

    const type = data.type;

    if (type === 'request_account') {
      const { name, phone } = data;
      if (db.users.find(u => u.name === name) || db.pendingRequests.find(r => r.name === name)) {
        return ws.send(JSON.stringify({ type: 'error', message: 'Nom déjà utilisé ou en attente.' }));
      }
      db.pendingRequests.push({ id: generateId(), name, phone });
      saveDB();
      broadcastAdminUpdate();
      ws.send(JSON.stringify({ type: 'request_success', name, phone }));
    }

    if (type === 'ping') {
      return ws.send(JSON.stringify({ type: 'pong' }));
    }

    if (type === 'logout') {
      clients.delete(ws);
      return broadcastLobby();
    }

    const clientData = clients.get(ws);

    if (type === 'fetch_updates') {
      if (!clientData) return;
      if (clientData.isAdmin) {
        ws.send(JSON.stringify({
          type: 'admin_update',
          pendingRequests: db.pendingRequests,
          users: db.users,
          games: Object.values(db.games),
          questions: questions,
          aiErrors: db.aiErrors || []
        }));
      }
      const userChallenges = db.challenges.filter(c => c.target === clientData.name || c.challenger === clientData.name);
      const userGames = Object.values(db.games).filter(g => (g.playerX === clientData.name || g.playerY === clientData.name));
      ws.send(JSON.stringify({ type: 'user_data', challenges: userChallenges, games: userGames, totalQuestions: questions.length }));
      
      const players = db.users.map(u => {
        let isOnline = false;
        for (const [clientWs, cd] of clients.entries()) {
          if (cd.name === u.name && clientWs.readyState === WebSocket.OPEN) isOnline = true;
        }
        let status = 'available';
        for (const gameId in db.games) {
          const g = db.games[gameId];
          if ((g.playerX === u.name || g.playerY === u.name) && g.phase !== 'ended') status = 'in_game';
        }
        return { name: u.name, isOnline, status };
      });
      ws.send(JSON.stringify({ type: 'lobby_update', players }));
      return;
    }

    if (type === 'login') {
      const { name, password, expoPushToken } = data;
      const user = db.users.find(u => u.name === name && u.password === password);
      if (user) {
        if (expoPushToken) user.expoPushToken = expoPushToken;
        saveDB();
        clients.set(ws, { name: user.name, isAdmin: user.isAdmin });
        ws.send(JSON.stringify({ type: 'login_success', name: user.name, isAdmin: user.isAdmin }));
        sendUserData(user.name);
        if (user.isAdmin) broadcastAdminUpdate();
        broadcastLobby();
      } else {
        ws.send(JSON.stringify({ type: 'login_error', message: 'Identifiants incorrects.' }));
      }
    }

    if (!clientData) return;

    if (clientData.isAdmin) {
      if (type === 'admin_approve') {
        const reqIndex = db.pendingRequests.findIndex(r => r.id === data.id);
        if (reqIndex !== -1) {
          const req = db.pendingRequests[reqIndex];
          const pwd = generatePassword();
          db.users.push({ name: req.name, password: pwd, isAdmin: false });
          db.pendingRequests.splice(reqIndex, 1);
          saveDB();
          broadcastAdminUpdate();
          broadcastLobby();
          ws.send(JSON.stringify({ type: 'admin_password_show', name: req.name, password: pwd, phone: req.phone }));
        }
      }
      if (type === 'admin_reject') {
        db.pendingRequests = db.pendingRequests.filter(r => r.id !== data.id);
        saveDB();
        broadcastAdminUpdate();
      }
      if (type === 'admin_delete_user') {
        if (data.name !== 'Charles') {
          db.users = db.users.filter(u => u.name !== data.name);
          saveDB();
          broadcastAdminUpdate();
          broadcastLobby();
        }
      }
      if (type === 'admin_reset_password') {
        const u = db.users.find(u => u.name === data.name);
        if (u && !u.isAdmin) {
          const pwd = generatePassword();
          u.password = pwd;
          saveDB();
          broadcastAdminUpdate();
          ws.send(JSON.stringify({ type: 'admin_password_show', name: u.name, password: pwd }));
        }
      }
      if (type === 'admin_save_questions') {
        questions = data.questions;
        saveQuestions();
        broadcastAdminUpdate();
      }
      if (type === 'admin_clear_ai_errors') {
        db.aiErrors = [];
        saveDB();
        broadcastAdminUpdate();
      }
      if (type === 'admin_restore_users') {
        // Le téléphone de l'admin envoie sa sauvegarde de secours
        if (data.users && Array.isArray(data.users)) {
          // Ajouter les utilisateurs de la sauvegarde S'ILS n'existent pas déjà
          data.users.forEach(backupUser => {
            const exists = db.users.find(u => u.name === backupUser.name);
            if (!exists) {
              db.users.push(backupUser);
            }
          });
          saveDB();
          broadcastAdminUpdate();
        }
      }
    }

    if (type === 'challenge') {
      const { targetName } = data;
      if (db.challenges.find(c => (c.challenger === clientData.name && c.target === targetName) || (c.challenger === targetName && c.target === clientData.name))) {
        return ws.send(JSON.stringify({ type: 'error', message: 'Défi déjà en attente avec ce joueur.' }));
      }
      const challenge = { id: generateId(), challenger: clientData.name, target: targetName, timestamp: Date.now() };
      db.challenges.push(challenge);
      saveDB();
      sendToUser(targetName, { type: 'challenge_received', challenge });
      sendUserData(clientData.name);
      sendPushNotification(targetName, 'Nouveau défi !', `${clientData.name} vous a défié dans Découvre-moi.`);
    }

    if (type === 'accept_challenge') {
      const { id } = data;
      const challengeIndex = db.challenges.findIndex(c => c.id === id);
      if (challengeIndex !== -1) {
        const challenge = db.challenges[challengeIndex];
        db.challenges.splice(challengeIndex, 1);
        
        const gameId = generateId();
        const pairKey = [challenge.challenger, challenge.target].sort().join('_');
        const previouslyUsed = (db.playedQuestions && db.playedQuestions[pairKey]) ? db.playedQuestions[pairKey] : [];

        db.games[gameId] = {
          id: gameId,
          playerX: challenge.challenger,
          playerY: challenge.target,
          turn: 'X',
          phase: 'choose',
          usedNumbersX: [],
          usedNumbersY: [],
          usedQuestionIds: [...previouslyUsed],
          currentQuestion: null,
          currentAnswer: null,
          history: [], // For AI Voyant
          lastAIComment: null,
          jokers: {
            [challenge.challenger]: { esquive: 1, miroir: 1 },
            [challenge.target]: { esquive: 1, miroir: 1 }
          },
          interrogationQuestions: [],
          interrogationAnswers: {
            [challenge.challenger]: [],
            [challenge.target]: []
          },
          icebreakerMessage: null
        };
        updateGameState(db.games[gameId]);
        sendUserData(challenge.challenger);
        sendUserData(challenge.target);
        sendPushNotification(challenge.challenger, 'Défi accepté !', `${challenge.target} a accepté votre défi. C'est à vous de jouer !`);
      }
    }

    if (type === 'reject_challenge') {
      const { id } = data;
      const challengeIndex = db.challenges.findIndex(c => c.id === id);
      if (challengeIndex !== -1) {
        const challenge = db.challenges[challengeIndex];
        db.challenges.splice(challengeIndex, 1);
        saveDB();
        sendUserData(challenge.challenger);
        sendUserData(challenge.target);
        sendPushNotification(challenge.challenger, 'Défi refusé', `${challenge.target} a décliné le défi.`);
      }
    }

    if (type === 'play_turn_joker') {
      const { gameId, jokerType } = data; // 'esquive' ou 'miroir'
      const game = db.games[gameId];
      if (game && game.jokers && game.jokers[clientData.name] && game.jokers[clientData.name][jokerType] > 0) {
        
        if (jokerType === 'esquive' && game.phase === 'answer' && game.turn === (game.playerX === clientData.name ? 'Y' : 'X')) {
          // Celui qui doit répondre esquive.
          game.jokers[clientData.name].esquive--;
          game.phase = 'choose';
          game.currentQuestion = null;
          game.turn = game.turn === 'X' ? 'Y' : 'X'; // Il perd son tour de réponse, ça repasse à l'autre de choisir (ou à lui)
          // Wait, if Y was answering, X chose. If Y dodges, it becomes Y's turn to choose.
          // Yes, turn flips.
          updateGameState(game);
          const opponent = game.turn === 'X' ? game.playerY : game.playerX;
          sendPushNotification(opponent, "Joker Esquive !", `${clientData.name} a esquivé la question. C'est à lui/elle de choisir un numéro.`);
        }
        
        if (jokerType === 'miroir' && game.phase === 'answer' && game.turn === (game.playerX === clientData.name ? 'Y' : 'X')) {
          // Celui qui doit répondre utilise le miroir.
          game.jokers[clientData.name].miroir--;
          // La question reste, mais le tour change pour que l'autre doive répondre.
          game.turn = game.turn === 'X' ? 'Y' : 'X';
          updateGameState(game);
          const opponent = game.turn === 'X' ? game.playerY : game.playerX;
          sendPushNotification(opponent, "Joker Miroir !", `${clientData.name} a retourné la question contre toi ! À toi d'y répondre.`);
        }
      }
    }

    if (type === 'play_turn_choose') {
      const { gameId, number } = data;
      const game = db.games[gameId];
      if (game && game.turn === (game.playerX === clientData.name ? 'X' : 'Y') && game.phase === 'choose') {
        const num = parseInt(number);
        const usedArr = game.turn === 'X' ? game.usedNumbersX : game.usedNumbersY;
        if (usedArr.includes(num)) return ws.send(JSON.stringify({ type: 'game_error', message: 'Numéro déjà choisi.' }));
        if (game.usedQuestionIds.length >= questions.length) return ws.send(JSON.stringify({ type: 'game_error', message: 'Plus aucune question.' }));
        
        usedArr.push(num);
        const unusedQuestions = questions.filter(q => !game.usedQuestionIds.includes(q.id));
        const randomQ = unusedQuestions[Math.floor(Math.random() * unusedQuestions.length)];
        
        game.usedQuestionIds.push(randomQ.id);
        
        // Mémoriser pour les prochaines parties entre ces deux joueurs
        const pairKey = [game.playerX, game.playerY].sort().join('_');
        if (!db.playedQuestions) db.playedQuestions = {};
        if (!db.playedQuestions[pairKey]) db.playedQuestions[pairKey] = [];
        if (!db.playedQuestions[pairKey].includes(randomQ.id)) {
          db.playedQuestions[pairKey].push(randomQ.id);
        }

        game.currentQuestion = randomQ;
        game.phase = 'answer';
        updateGameState(game);
        
        const opponent = game.turn === 'X' ? game.playerY : game.playerX;
        sendPushNotification(opponent, "À ton tour !", `${clientData.name} a choisi un numéro. Découvre la question secrète !`);
      }
    }

    if (type === 'play_turn_answer') {
      const { gameId, answer } = data;
      const game = db.games[gameId];
      const answeringTurn = game.turn === 'X' ? 'Y' : 'X';
      const isMyTurnToAnswer = (answeringTurn === 'X' && game.playerX === clientData.name) || 
                               (answeringTurn === 'Y' && game.playerY === clientData.name);
      
      if (game && isMyTurnToAnswer && game.phase === 'answer') {
        game.currentAnswer = answer;
        game.phase = 'validate';
        game.validationFeedback = null; // Clear feedback
        updateGameState(game);
        
        const opponent = answeringTurn === 'X' ? game.playerY : game.playerX;
        sendPushNotification(opponent, "Réponse reçue !", `${clientData.name} a répondu à la question. À toi de valider.`);
      }
    }

    if (type === 'play_turn_validate') {
      const { gameId, action, score, feedbackText } = data; // score 1 to 5
      const game = db.games[gameId];
      const isValidatingTurn = (game.turn === 'X' && game.playerX === clientData.name) || 
                               (game.turn === 'Y' && game.playerY === clientData.name);
                               
      if (game && isValidatingTurn && game.phase === 'validate') {
        const opponent = game.turn === 'X' ? game.playerY : game.playerX;
        
        if (action === 'valid') {
          // Calculate AI comment asynchronously, but save state first
          const questionText = game.currentQuestion.question;
          const answerText = game.currentAnswer;
          const answerer = opponent;
          
          game.history.push({
            question: questionText,
            answer: answerText,
            answeredBy: answerer,
            score: score || 3
          });
          
          game.turn = game.turn === 'X' ? 'Y' : 'X';
          game.phase = 'choose';
          game.currentQuestion = null;
          game.currentAnswer = null;
          game.lastAIComment = "Le vieux sage analyse votre réponse..."; // Message d'attente
          
          // Sauvegarder tout de suite pour fluidité
          updateGameState(game);
          sendPushNotification(opponent, "Réponse validée", `${clientData.name} a validé ta réponse. C'est à toi de choisir un numéro !`);
          
          // Appeler l'IA en arrière-plan
          callGroqAPI([
            { role: "system", content: "Tu es un vieux sage africain très expérimenté dans les relations amoureuses. Tu parles avec beaucoup de sagesse, de profondeur, un peu d'humour et de mysticisme. Ne te répète jamais. Tu dois être direct et percutant." },
            { role: "user", content: `Deux personnes qui apprennent à se connaître (pour voir s'ils peuvent se mettre en couple) jouent à un jeu de révélation.\nQuestion posée : "${questionText}"\nRéponse de ${answerer} : "${answerText}"\nLe partenaire a évalué la réponse avec la note secrète de ${score}/5 (5 = totalement d'accord/satisfait, 1 = désaccord/déçu).\n\nIMPORTANT: NE RÉVÈLE JAMAIS LA NOTE EXACTE OU LE NOMBRE D'ÉTOILES dans ton commentaire ! Garde le secret.\nFais un commentaire de vieux sage TRÈS COURT (une seule phrase dynamique) pour analyser ce que cette réponse et cette note révèlent sur leur compatibilité naissante. Adresse-toi à eux directement.` }
          ], 80).then(aiComment => {
            if (db.games[gameId]) { // Ensure game still exists
              db.games[gameId].lastAIComment = aiComment;
              updateGameState(db.games[gameId]);
            }
          });
          
        } else if (action === 'details') {
          game.phase = 'answer';
          game.validationFeedback = feedbackText 
            ? `🔍 Votre partenaire a demandé plus de détails : "${feedbackText}"` 
            : "🔍 Votre partenaire a demandé plus de détails sur votre réponse.";
          sendPushNotification(opponent, "Plus de détails demandés", `${clientData.name} souhaite que tu développes ta réponse.`);
          updateGameState(game);
        } else if (action === 'reject') {
          game.phase = 'answer';
          game.validationFeedback = "❌ Votre partenaire a refusé votre réponse (hors sujet). Veuillez recommencer.";
          sendPushNotification(opponent, "Réponse rejetée", `${clientData.name} estime que tu es hors sujet. Recommence !`);
          updateGameState(game);
        }
      }
    }
    
    if (type === 'grace_reply') {
      const { reply } = data;
      sendPushNotification('Charles', 'Secret', `Grâce a répondu : "${reply}" à votre message caché.`);
    }
    
    if (type === 'end_game') {
      const { gameId } = data;
      const game = db.games[gameId];
      if (game && game.phase !== 'ended' && game.phase !== 'interrogation') {
        game.phase = 'interrogation'; // Nouvelle phase
        
        // Calcul du score de compatibilité
        let totalScore = 0;
        let maxScore = 0;
        let summaryText = "";
        
        if (game.history.length > 0) {
          game.history.forEach((h, index) => {
            totalScore += h.score;
            maxScore += 5;
            summaryText += `Q${index+1}: ${h.question} | Rép de ${h.answeredBy}: ${h.answer}\n`;
          });
          game.compatibilityScore = Math.round((totalScore / maxScore) * 100);
        } else {
          game.compatibilityScore = 50;
        }
        
        updateGameState(game);
        
        const otherPlayer = game.playerX === clientData.name ? game.playerY : game.playerX;
        sendPushNotification(otherPlayer, "Le Voyant vous appelle...", `${clientData.name} veut terminer. Répondez à l'interrogatoire secret du voyant !`);

        // Demander à l'IA de générer 3 questions d'introspection
        callGroqAPI([
          { role: "system", content: "Tu es un psychologue expert. Génère 3 questions d'introspection intimes pour évaluer si deux personnes sont prêtes à se mettre en couple. Rédige les véritables questions ! Renvoie UNIQUEMENT un tableau JSON valide contenant les textes exacts des questions (ex: [\"Qu'est-ce qui vous fait peur ?\", \"Pourquoi pensez-vous que...\", \"Êtes-vous prêt à...\"]) sans aucun autre texte." },
          { role: "user", content: `Voici l'historique de leur conversation : ${summaryText.substring(0, 500)}. Base-toi sur les thèmes abordés pour cibler les questions.` }
        ], 150).then(questionsText => {
          if (db.games[gameId]) {
            try {
              let parsedQuestions = JSON.parse(questionsText);
              if (!Array.isArray(parsedQuestions)) throw new Error("Not an array");
              db.games[gameId].interrogationQuestions = parsedQuestions.slice(0, 3);
            } catch (e) {
              // Fallback
              db.games[gameId].interrogationQuestions = [
                "Après ces échanges, quelle est votre impression sincère sur l'autre ?",
                "Qu'est-ce qui vous a le plus surpris chez lui/elle ?",
                "Êtes-vous prêt(e) à prendre le risque d'aller plus loin avec lui/elle ?"
              ];
            }
            updateGameState(db.games[gameId]);
          }
        });
      }
    }

    if (type === 'play_turn_interrogation_answer') {
      const { gameId, answers, freeComment } = data; // answers est un tableau de 3 réponses
      const game = db.games[gameId];
      if (game && game.phase === 'interrogation') {
        game.interrogationAnswers[clientData.name] = { answers, freeComment };
        updateGameState(game);

        // Si les deux ont répondu, on lance le verdict final !
        if (game.interrogationAnswers[game.playerX].answers && game.interrogationAnswers[game.playerY].answers) {
          game.phase = 'ended';
          updateGameState(game);

          let summaryText = "";
          game.history.forEach((h, index) => {
            summaryText += `Q${index+1}: ${h.question} | Rép de ${h.answeredBy}: ${h.answer}\n`;
          });

          const secretX = `A répondu aux questions secrètes : ${JSON.stringify(game.interrogationAnswers[game.playerX].answers)}. Commentaire libre : ${game.interrogationAnswers[game.playerX].freeComment || 'Aucun'}`;
          const secretY = `A répondu aux questions secrètes : ${JSON.stringify(game.interrogationAnswers[game.playerY].answers)}. Commentaire libre : ${game.interrogationAnswers[game.playerY].freeComment || 'Aucun'}`;

          // Appel IA pour Verdict
          callGroqAPI([
            { role: "system", content: "Tu es un voyant mystique spécialisé dans les rencontres amoureuses. Tu tutoies les deux personnes. Utilise des métaphores (astres, alchimie)." },
            { role: "user", content: `Historique : ${summaryText}\nSecrets de ${game.playerX} : ${secretX}\nSecrets de ${game.playerY} : ${secretY}\n\nIMPORTANT: NE RÉSUME SURTOUT PAS CE QU'ILS ONT DIT, c'est strictement interdit ! Ne répète pas leurs mots ! Donne directement et UNIQUEMENT ton AVIS PERSONNEL tranché sur leur potentiel amoureux (3-4 phrases max). Tu dois absolument leur proposer une suite ou une action concrète à la fin (ex: mettez-vous en couple, fuyez, expérimentez encore un peu).` }
          ], 300).then(verdict => {
            if (db.games[gameId]) {
              db.games[gameId].aiVerdict = verdict;
              updateGameState(db.games[gameId]);
            }
          });

          // Appel IA pour Brise-Glace WhatsApp
          callGroqAPI([
            { role: "system", content: "Tu es un ami entremetteur drôle et charismatique. Rédige un message WhatsApp de 'premier pas' très court, drôle et accrocheur." },
            { role: "user", content: `Génère juste un message texte d'accroche (sans guillemets) basé sur un de leurs points communs évoqués dans cet historique : ${summaryText}` }
          ], 100).then(icebreaker => {
            if (db.games[gameId]) {
              db.games[gameId].icebreakerMessage = icebreaker;
              updateGameState(db.games[gameId]);
            }
          });
        }
      }
    }
    
    if (type === 'leave_game') {
      const { gameId } = data;
      if (db.games[gameId]) {
        const g = db.games[gameId];
        delete db.games[gameId];
        saveDB();
        const otherPlayer = g.playerX === clientData.name ? g.playerY : g.playerX;
        sendUserData(clientData.name);
        sendUserData(otherPlayer);
        broadcastLobby();
        broadcastAdminUpdate();
        // If it wasn't an ended game, notify
        if (g.phase !== 'ended') {
          sendPushNotification(otherPlayer, "Partie terminée", `${clientData.name} a quitté la partie.`);
        }
      }
    }
    
  });

  ws.on('close', () => {
    const clientData = clients.get(ws);
    clients.delete(ws);
    if (clientData) {
      broadcastLobby();
    }
  });
});


// Endpoint de test IA (temporaire)
app.get('/test-ai', async (req, res) => {
  try {
    const result = await callGroqAPI([
      { role: "system", content: "Tu es un sage africain." },
      { role: "user", content: "Dis bonjour en une phrase." }
    ], 30);
    res.json({ success: true, response: result, errors: db.aiErrors });
  } catch(e) {
    res.json({ success: false, error: e.message, errors: db.aiErrors });
  }
});

const PORT = process.env.PORT || 8080;
server.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});
