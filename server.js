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

// Serve static files
app.use(express.static(__dirname));

// Default data
let db = {
  users: [
    { name: 'Charles', password: 'Audrey', isAdmin: true }
  ],
  pendingRequests: []
};
let questions = [];
let games = {}; 
let clients = new Map(); // ws -> { name, isAdmin }

function loadDB() {
  if (fs.existsSync(DB_FILE)) {
    try {
      db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
      // Ensure Charles is admin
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
  return crypto.randomBytes(4).toString('hex'); // 8 characters
}

function generateId() {
  return crypto.randomBytes(8).toString('hex');
}

loadDB();
loadQuestions();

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
    // Check if in game
    let status = 'available';
    for (const gameId in games) {
      const g = games[gameId];
      if (g.playerX === u.name || g.playerY === u.name) {
        status = 'in_game';
      }
    }
    return { name: u.name, isOnline, status };
  });

  const msg = JSON.stringify({ type: 'lobby_update', players });
  for (const [clientWs, clientData] of clients.entries()) {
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
    games: Object.values(games),
    questions: questions
  });
}

function updateGameState(game) {
  // Sync state to both players
  const stateMsg = { type: 'game_state', state: game };
  sendToUser(game.playerX, stateMsg);
  sendToUser(game.playerY, stateMsg);
  broadcastLobby(); // Update statuses if changed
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
      // check if exists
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
      const { name, password } = data;
      const user = db.users.find(u => u.name === name && u.password === password);
      if (user) {
        clients.set(ws, { name: user.name, isAdmin: user.isAdmin });
        ws.send(JSON.stringify({ type: 'login_success', name: user.name, isAdmin: user.isAdmin }));
        
        // Reconnect logic
        for (const gameId in games) {
          const g = games[gameId];
          if (g.playerX === user.name || g.playerY === user.name) {
            clearTimeout(g.disconnectTimer);
            updateGameState(g);
          }
        }

        if (user.isAdmin) {
          broadcastAdminUpdate();
        }
        broadcastLobby();
      } else {
        ws.send(JSON.stringify({ type: 'login_error', message: 'Identifiants incorrects.' }));
      }
    }

    const clientData = clients.get(ws);
    if (!clientData) return;

    // ADMIN ACTIONS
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
    if (true) { // Everyone can play
      if (type === 'challenge') {
        const { targetName } = data;
        const targetOnline = [...clients.values()].find(c => c.name === targetName);
        if (targetOnline) {
          sendToUser(targetName, { type: 'challenge_received', challengerName: clientData.name });
        }
      }
      if (type === 'accept_challenge') {
        const { challengerName } = data;
        // Start game
        const gameId = generateId();
        games[gameId] = {
          id: gameId,
          playerX: challengerName,
          playerY: clientData.name,
          turn: 'X',
          phase: 'choose',
          usedNumbersX: [],
          usedNumbersY: [],
          usedQuestionIds: [],
          currentQuestion: null,
          currentAnswer: null
        };
        updateGameState(games[gameId]);
      }
      if (type === 'reject_challenge') {
        sendToUser(data.challengerName, { type: 'challenge_rejected', targetName: clientData.name });
      }
      
      // Game moves
      if (type === 'play_turn_choose') {
        const { gameId, number } = data;
        const game = games[gameId];
        if (game && game.turn === (game.playerX === clientData.name ? 'X' : 'Y') && game.phase === 'choose') {
          const num = parseInt(number);
          const usedArr = game.turn === 'X' ? game.usedNumbersX : game.usedNumbersY;
          if (usedArr.includes(num)) {
            ws.send(JSON.stringify({ type: 'game_error', message: 'Ce numéro a déjà été choisi par vous.' }));
            return;
          }
          if (game.usedQuestionIds.length >= questions.length) {
             ws.send(JSON.stringify({ type: 'game_error', message: 'Plus aucune question disponible.' }));
             return;
          }
          
          usedArr.push(num);
          
          // Pick a random unused question
          const unusedQuestions = questions.filter(q => !game.usedQuestionIds.includes(q.id));
          const randomQ = unusedQuestions[Math.floor(Math.random() * unusedQuestions.length)];
          
          game.usedQuestionIds.push(randomQ.id);
          game.currentQuestion = randomQ;
          game.phase = 'answer';
          updateGameState(game);
        }
      }

      if (type === 'play_turn_answer') {
        const { gameId, answer } = data;
        const game = games[gameId];
        // The one answering is the OTHER player
        const answeringTurn = game.turn === 'X' ? 'Y' : 'X';
        const isMyTurnToAnswer = (answeringTurn === 'X' && game.playerX === clientData.name) || 
                                 (answeringTurn === 'Y' && game.playerY === clientData.name);
        
        if (game && isMyTurnToAnswer && game.phase === 'answer') {
          game.currentAnswer = answer;
          game.phase = 'validate';
          updateGameState(game);
        }
      }

      if (type === 'play_turn_validate') {
        const { gameId, action } = data;
        const game = games[gameId];
        // The one validating is the one who chose the number
        const isValidatingTurn = (game.turn === 'X' && game.playerX === clientData.name) || 
                                 (game.turn === 'Y' && game.playerY === clientData.name);
                                 
        if (game && isValidatingTurn && game.phase === 'validate') {
          if (action === 'valid') {
            game.turn = game.turn === 'X' ? 'Y' : 'X'; // swap turns
            game.phase = 'choose';
            game.currentQuestion = null;
            game.currentAnswer = null;
          } else if (action === 'details') {
            game.phase = 'answer';
            sendToUser(game.turn === 'X' ? game.playerY : game.playerX, { type: 'notification', message: `${clientData.name} souhaite plus de détails sur ta réponse.` });
          } else if (action === 'reject') {
            game.phase = 'answer';
            sendToUser(game.turn === 'X' ? game.playerY : game.playerX, { type: 'notification', message: `Ta réponse ne correspond pas à la question selon ${clientData.name}.` });
          }
          updateGameState(game);
        }
      }
      
      if (type === 'leave_game') {
        const { gameId } = data;
        if (games[gameId]) {
          delete games[gameId];
          broadcastLobby();
          broadcastAdminUpdate();
        }
      }
    }
  });

  ws.on('close', () => {
    const clientData = clients.get(ws);
    clients.delete(ws);
    if (clientData) {
      if (clientData.isAdmin) {
        // admin disconnected
      }
      broadcastLobby();
      // check games
        for (const gameId in games) {
          const g = games[gameId];
          if (g.playerX === clientData.name || g.playerY === clientData.name) {
            // Notify other player
            const otherPlayer = g.playerX === clientData.name ? g.playerY : g.playerX;
            sendToUser(otherPlayer, { type: 'notification', message: `⚠️ ${clientData.name} s'est déconnecté — en attente de reconnexion.` });
            
            // start 10 min timer to cancel game
            g.disconnectTimer = setTimeout(() => {
              if (games[gameId]) {
                delete games[gameId];
                sendToUser(otherPlayer, { type: 'notification', message: `La partie a été annulée car ${clientData.name} ne s'est pas reconnecté.` });
                sendToUser(otherPlayer, { type: 'game_cancelled' });
                broadcastLobby();
                broadcastAdminUpdate();
              }
            }, 10 * 60 * 1000);
          }
        }
    }
  });
});

const PORT = process.env.PORT || 8080;
server.listen(PORT, () => {
  console.log(`Server listening on port ${PORT}`);
});
