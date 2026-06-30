const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const DB_FILE = path.join(__dirname, 'db.json');
const QUESTIONS_FILE = path.join(__dirname, 'questions.json');

app.use(express.static(__dirname));

let db = {
  users: [{ name: 'Charles', password: 'Audrey', isAdmin: true }],
  pendingRequests: [],
  challenges: [],
  games: {}
};
let questions = [];
let clients = new Map(); // ws -> { name, isAdmin }

function loadDB() {
  if (fs.existsSync(DB_FILE)) {
    try {
      const loadedDb = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      db = { ...db, ...loadedDb };
      if (!db.challenges) db.challenges = [];
      if (!db.games) db.games = {};
      
      const charles = db.users.find(u => u.name === 'Charles');
      if (!charles) {
        db.users.push({ name: 'Charles', password: 'Audrey', isAdmin: true });
      } else {
        charles.isAdmin = true;
      }
    } catch (e) {
      console.error('Error reading db.json, using default', e);
    }
  }
}

function saveDB() {
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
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
  fs.writeFileSync(QUESTIONS_FILE, JSON.stringify(questions, null, 2));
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
        headers: {
          'Accept': 'application/json',
          'Accept-encoding': 'gzip, deflate',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          to: user.expoPushToken,
          sound: 'default',
          title: title,
          body: body,
        }),
      });
    } catch (err) {
      console.error('Error sending push notification', err);
    }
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
      if (g.playerX === u.name || g.playerY === u.name) {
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
  // Envoie les défis et les jeux de cet utilisateur
  const userChallenges = db.challenges.filter(c => c.target === name || c.challenger === name);
  const userGames = Object.values(db.games).filter(g => g.playerX === name || g.playerY === name);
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
  ws.on('message', (message) => {
    let data;
    try {
      data = JSON.parse(message);
    } catch (e) { return; }

    const type = data.type;

    if (type === 'request_account') {
      const { name, phone } = data;
      if (db.users.find(u => u.name === name) || db.pendingRequests.find(r => r.name === name)) {
        ws.send(JSON.stringify({ type: 'error', message: 'Nom déjà utilisé ou en attente.' }));
        return;
      }
      db.pendingRequests.push({ id: generateId(), name, phone, timestamp: Date.now() });
      saveDB();
      broadcastAdminUpdate();
      ws.send(JSON.stringify({ type: 'request_success' }));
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

    const clientData = clients.get(ws);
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
          ws.send(JSON.stringify({ type: 'admin_password_show', name: req.name, password: pwd }));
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
    }

    // PLAYER ACTIONS
    if (type === 'challenge') {
      const { targetName } = data;
      // Empêcher les doubles défis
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
        db.games[gameId] = {
          id: gameId,
          playerX: challenge.challenger,
          playerY: challenge.target,
          turn: 'X',
          phase: 'choose',
          usedNumbersX: [],
          usedNumbersY: [],
          usedQuestionIds: [],
          currentQuestion: null,
          currentAnswer: null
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
        updateGameState(game);
        
        const opponent = answeringTurn === 'X' ? game.playerY : game.playerX;
        sendPushNotification(opponent, "Réponse reçue !", `${clientData.name} a répondu à la question. À toi de valider.`);
      }
    }

    if (type === 'play_turn_validate') {
      const { gameId, action } = data;
      const game = db.games[gameId];
      const isValidatingTurn = (game.turn === 'X' && game.playerX === clientData.name) || 
                               (game.turn === 'Y' && game.playerY === clientData.name);
                               
      if (game && isValidatingTurn && game.phase === 'validate') {
        const opponent = game.turn === 'X' ? game.playerY : game.playerX;
        
        if (action === 'valid') {
          game.turn = game.turn === 'X' ? 'Y' : 'X'; // swap turns
          game.phase = 'choose';
          game.currentQuestion = null;
          game.currentAnswer = null;
          sendPushNotification(opponent, "Réponse validée", `${clientData.name} a validé ta réponse. C'est à toi de choisir un numéro !`);
        } else if (action === 'details') {
          game.phase = 'answer';
          sendPushNotification(opponent, "Plus de détails demandés", `${clientData.name} souhaite plus de détails sur ta réponse.`);
        } else if (action === 'reject') {
          game.phase = 'answer';
          sendPushNotification(opponent, "Réponse rejetée", `${clientData.name} estime que tu es hors sujet. Recommence !`);
        }
        updateGameState(game);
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
        sendPushNotification(otherPlayer, "Partie terminée", `${clientData.name} a quitté la partie.`);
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

const PORT = process.env.PORT || 8080;
server.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});
