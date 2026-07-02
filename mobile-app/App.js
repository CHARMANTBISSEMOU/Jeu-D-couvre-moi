import React, { useState, useEffect, useRef } from 'react';
import { StyleSheet, Text, View, TextInput, TouchableOpacity, ScrollView, Alert, Platform, Modal, KeyboardAvoidingView, AppState, Linking, Animated } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import * as Updates from 'expo-updates';

const SERVER_URL = 'wss://app-5eced407-75c6-4177-b493-bf30426cb31c.cleverapps.io';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowAlert: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export default function App() {
  const [view, setView] = useState('login'); 
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  
  const [user, setUser] = useState(null);
  const [expoPushToken, setExpoPushToken] = useState('');
  
  const [players, setPlayers] = useState([]);
  const [challenges, setChallenges] = useState([]);
  const [games, setGames] = useState([]);
  const [currentGameId, setCurrentGameId] = useState(null);
  const [adminData, setAdminData] = useState(null);

  // Étoiles de validation
  const [showStarModal, setShowStarModal] = useState(false);
  const [pendingValidationAction, setPendingValidationAction] = useState(null);

  const [selectedNumber, setSelectedNumber] = useState('');
  const [answerText, setAnswerText] = useState('');
  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const [detailsText, setDetailsText] = useState('');

  // Nouveautés V2
  const [showTutorial, setShowTutorial] = useState(false);
  const [interrogationAnswersLocal, setInterrogationAnswersLocal] = useState(["", "", ""]);
  const [interrogationCommentLocal, setInterrogationCommentLocal] = useState("");
  const [currentInterrogationIndex, setCurrentInterrogationIndex] = useState(0);
  const [totalQuestions, setTotalQuestions] = useState(179);
  const [showGraceModal, setShowGraceModal] = useState(false);

  const ws = useRef(null);
  const heartbeatAnim = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    // Animation de base du coeur
    Animated.loop(
      Animated.sequence([
        Animated.timing(heartbeatAnim, { toValue: 1.1, duration: 800, useNativeDriver: true }),
        Animated.timing(heartbeatAnim, { toValue: 1, duration: 800, useNativeDriver: true })
      ])
    ).start();
  }, []);

  useEffect(() => {
    if (showGraceModal) {
      setTimeout(() => {
        setShowGraceModal(false);
      }, 3000);
    }
  }, [showGraceModal]);

  useEffect(() => {
    registerForPushNotificationsAsync().then(token => setExpoPushToken(token));
    connectWebSocket();
    checkLocalLogin();
    checkTutorial();

    async function checkTutorial() {
      try {
        const hasSeen = await AsyncStorage.getItem('hasSeenTutorialV2');
        if (!hasSeen) {
          setShowTutorial(true);
        }
      } catch (e) { console.log(e); }
    }
    
    // Vérification des mises à jour OTA
    async function checkOTAUpdates() {
      try {
        if (!__DEV__) {
          const update = await Updates.checkForUpdateAsync();
          if (update.isAvailable) {
            Alert.alert('Mise à jour', 'Une nouvelle version est en cours de téléchargement...', [], { cancelable: false });
            await Updates.fetchUpdateAsync();
            Alert.alert('Mise à jour prête', 'L\'application va redémarrer pour appliquer la mise à jour.', [
              { text: 'OK', onPress: () => Updates.reloadAsync() }
            ]);
          }
        }
      } catch (error) {
        console.log(`Erreur OTA : ${error}`);
      }
    }
    checkOTAUpdates();
    
    const subscription = AppState.addEventListener('change', nextAppState => {
      if (nextAppState === 'active') {
        if (!ws.current || ws.current.readyState === WebSocket.CLOSED) {
          connectWebSocket();
        }
      }
    });

    return () => { 
      subscription.remove();
      if (ws.current) ws.current.close(); 
    };
  }, []);

  const checkLocalLogin = async () => {
    try {
      const savedName = await AsyncStorage.getItem('name');
      const savedPassword = await AsyncStorage.getItem('password');
      if (savedName && savedPassword) {
        setName(savedName);
        setPassword(savedPassword);
      }
    } catch (e) { console.error(e); }
  };

  const connectWebSocket = () => {
    ws.current = new WebSocket(SERVER_URL);
    
    ws.current.onopen = async () => {
      console.log('Connecté au serveur');
      const savedName = await AsyncStorage.getItem('name');
      const savedPassword = await AsyncStorage.getItem('password');
      if (savedName && savedPassword) {
        let token = expoPushToken;
        if (!token) token = await registerForPushNotificationsAsync();
        ws.current.send(JSON.stringify({ type: 'login', name: savedName, password: savedPassword, expoPushToken: token }));
      }
    };

    ws.current.onmessage = (e) => {
      const data = JSON.parse(e.data);
      if (data.type === 'login_success') {
        setUser({ name: data.name, isAdmin: data.isAdmin });
        setView(data.isAdmin ? 'admin' : 'lobby');
        if (data.name === 'Grâce' || data.name === 'Grace') {
          AsyncStorage.getItem('hasSeenGraceMessage').then(seen => {
            if (!seen) {
              setShowGraceModal(true);
              AsyncStorage.setItem('hasSeenGraceMessage', 'true');
            }
          });
        }
      } else if (data.type === 'pong') {
        // Ping response received
      } else if (data.type === 'login_error') {
        Alert.alert('Erreur', data.message);
        AsyncStorage.removeItem('name');
        AsyncStorage.removeItem('password');
      } else if (data.type === 'lobby_update') {
        setPlayers(data.players);
      } else if (data.type === 'user_data') {
        setChallenges(data.challenges);
        setGames(data.games);
        if (data.totalQuestions) setTotalQuestions(data.totalQuestions);
      } else if (data.type === 'game_state') {
        setGames(prev => {
          const index = prev.findIndex(g => g.id === data.state.id);
          if (index >= 0) {
            const newGames = [...prev];
            newGames[index] = data.state;
            return newGames;
          }
          return [...prev, data.state];
        });
      } else if (data.type === 'admin_update') {
        setAdminData({
          users: data.users,
          pendingRequests: data.pendingRequests,
          games: data.games || [],
          questions: data.questions || [],
          aiErrors: data.aiErrors || []
        });
        // Sauvegarde automatique de la base de données sur le téléphone de l'Admin
        AsyncStorage.setItem('backup_users', JSON.stringify(data.users)).catch(e => console.log(e));
      } else if (data.type === 'admin_password_show') {
        Alert.alert(
          'Nouveau compte',
          `Mot de passe de ${data.name} : ${data.password}\n\nEnvoyer les accès via WhatsApp ?`,
          [
            { text: 'Non, fermer', style: 'cancel' },
            { 
              text: 'Envoyer (WhatsApp)', 
              onPress: () => {
                if (data.phone) {
                  let formattedPhone = data.phone.replace(/\D/g, '');
                  if (formattedPhone.length === 9) formattedPhone = '237' + formattedPhone;
                  const msg = `Coucou ${data.name} ! Ton compte pour le jeu *Découvre-moi* vient d'être créé.\n\n👤 *Nom* : ${data.name}\n🔑 *Mot de passe* : ${data.password}\n\nAmuse-toi bien !`;
                  Linking.openURL(`https://wa.me/${formattedPhone}?text=${encodeURIComponent(msg)}`);
                }
              }
            }
          ]
        );
      } else if (data.type === 'error' || data.type === 'game_error') {
        Alert.alert('Oups', data.message);
      } else if (data.type === 'request_success') {
        Alert.alert(
          'Succès',
          'Votre demande a été envoyée ! Voulez-vous prévenir l\'Admin sur WhatsApp ?',
          [
            { text: 'Non', style: 'cancel' },
            {
              text: 'Oui, prévenir',
              onPress: () => {
                const msg = `Bonjour Admin, je viens de faire une demande de compte sur Découvre-moi.\nMon nom : ${data.name}\nMon numéro : ${data.phone}`;
                Linking.openURL(`https://wa.me/237697072836?text=${encodeURIComponent(msg)}`);
              }
            }
          ]
        );
      }
    };

    const refreshInterval = setInterval(() => {
      if (ws.current && ws.current.readyState === WebSocket.OPEN) {
        ws.current.send(JSON.stringify({ type: 'fetch_updates' }));
      }
    }, 1000); // Demander les données toutes les 1 seconde (remplace le ping)

    ws.current.onclose = () => {
      clearInterval(refreshInterval);
      setTimeout(connectWebSocket, 3000);
    };
  };


  // Restauration automatique si le serveur a redémarré (seul l'admin est présent sur le serveur)
  useEffect(() => {
    async function checkAndRestoreBackup() {
      if (user && user.isAdmin && adminData && adminData.users && adminData.users.length === 1) {
        try {
          const backupStr = await AsyncStorage.getItem('backup_users');
          if (backupStr) {
            const backupUsers = JSON.parse(backupStr);
            if (backupUsers.length > 1) {
              console.log("Restauration de la base de données depuis le téléphone !");
              if (ws.current && ws.current.readyState === WebSocket.OPEN) {
                ws.current.send(JSON.stringify({ type: 'admin_restore_users', users: backupUsers }));
              }
            }
          }
        } catch (e) { console.log(e); }
      }
    }
    checkAndRestoreBackup();
  }, [adminData, user]);

  const login = () => {
    if (!ws.current || ws.current.readyState !== WebSocket.OPEN) {
      return Alert.alert('Erreur', 'Connexion au serveur en cours, veuillez patienter...');
    }
    AsyncStorage.setItem('name', name);
    AsyncStorage.setItem('password', password);
    ws.current.send(JSON.stringify({ type: 'login', name, password, expoPushToken }));
  };
  const requestAccount = () => {
    if (!name || !phone) return Alert.alert('Erreur', 'Veuillez remplir le prénom et le numéro WhatsApp.');
    if (!ws.current || ws.current.readyState !== WebSocket.OPEN) {
      return Alert.alert('Erreur', 'Connexion au serveur en cours, veuillez patienter...');
    }
    ws.current.send(JSON.stringify({ type: 'request_account', name, phone }));
  };
  const logout = () => {
    AsyncStorage.removeItem('name');
    AsyncStorage.removeItem('password');
    setUser(null);
    setName('');
    setPassword('');
    setView('login');
    if (ws.current && ws.current.readyState === WebSocket.OPEN) {
      ws.current.send(JSON.stringify({ type: 'logout' }));
    }
  };

  const sendChallenge = (targetName) => {
    ws.current.send(JSON.stringify({ type: 'challenge', targetName }));
    Alert.alert(
      'Défi envoyé',
      `Vous avez défié ${targetName}. Voulez-vous lui envoyer une notification sur WhatsApp ?`,
      [
        { text: 'Non', style: 'cancel' },
        { 
          text: 'Oui, prévenir (WhatsApp)', 
          onPress: () => {
            const msg = `Salut ! Je viens de te lancer un défi sur le jeu *Découvre-moi*. Ouvre vite l'application pour accepter !`;
            Linking.openURL(`https://wa.me/?text=${encodeURIComponent(msg)}`);
          }
        }
      ]
    );
  };
  const acceptChallenge = (id) => ws.current.send(JSON.stringify({ type: 'accept_challenge', id }));
  const rejectChallenge = (id) => ws.current.send(JSON.stringify({ type: 'reject_challenge', id }));
  const playTurnChoose = (gameId, number) => ws.current.send(JSON.stringify({ type: 'play_turn_choose', gameId, number }));
  const playTurnAnswer = (gameId, answer) => {
    ws.current.send(JSON.stringify({ type: 'play_turn_answer', gameId, answer }));
    setAnswerText(''); // Vider la zone de texte quand on envoie la réponse
  };
  const playTurnValidate = (gameId, action, score = 3, feedbackText = null) => {
    ws.current.send(JSON.stringify({ type: 'play_turn_validate', gameId, action, score, feedbackText }));
  };
  const callVoyant = (gameId) => {
    Alert.alert("Voyant", "Voulez-vous vraiment terminer la partie pour consulter le voyant ?", [
      { text: "Annuler", style: "cancel" },
      { text: "Oui, consulter l'IA", onPress: () => ws.current.send(JSON.stringify({ type: 'end_game', gameId })) }
    ]);
  };
  
  const adminApprove = (id) => ws.current.send(JSON.stringify({ type: 'admin_approve', id }));
  const adminReject = (id) => ws.current.send(JSON.stringify({ type: 'admin_reject', id }));

  const renderLogin = () => (
    <ScrollView contentContainerStyle={{ flexGrow: 1, padding: 20, justifyContent: 'center' }} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>Découvre-moi</Text>
      <View style={styles.card}>
        <Text style={styles.subtitle}>Déjà inscrit ?</Text>
        <TextInput style={styles.input} placeholder="Prénom" value={name} onChangeText={setName} />
        <TextInput style={styles.input} placeholder="Mot de passe" secureTextEntry value={password} onChangeText={setPassword} />
        <TouchableOpacity style={styles.btnPrimary} onPress={login}><Text style={styles.btnText}>Se Connecter</Text></TouchableOpacity>
      </View>
      <View style={styles.card}>
        <Text style={styles.subtitle}>Nouveau joueur ?</Text>
        <TextInput style={styles.input} placeholder="Prénom" value={name} onChangeText={setName} />
        <TextInput style={styles.input} placeholder="N° WhatsApp" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
        <TouchableOpacity style={styles.btnSecondary} onPress={requestAccount}><Text style={styles.btnText}>Demander un accès</Text></TouchableOpacity>
      </View>
    </ScrollView>
  );

  const renderLobby = () => {
    const myChallenges = challenges.filter(c => c.target === user.name);
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.title}>Lobby</Text>
          <TouchableOpacity style={styles.btnLogout} onPress={logout}><Text style={styles.btnText}>Quitter</Text></TouchableOpacity>
        </View>
        <Text style={{color: 'white', marginBottom: 10}}>Bienvenue, {user.name} !</Text>
        {user.isAdmin && (
          <TouchableOpacity style={styles.btnOutline} onPress={() => setView('admin')}>
            <Text style={styles.btnOutlineText}>Retour Admin</Text>
          </TouchableOpacity>
        )}
        
        <ScrollView 
          style={{width: '100%', flex: 1}} 
          contentContainerStyle={{paddingBottom: 100}}
          keyboardShouldPersistTaps="handled"
        >
          {myChallenges.length > 0 && (
            <View style={styles.card}>
              <Text style={styles.subtitle}>Défis reçus</Text>
              {myChallenges.map(c => (
                <View key={c.id} style={styles.row}>
                  <Text style={styles.textBlack}>{c.challenger} vous défie !</Text>
                  <View style={{flexDirection: 'row', gap: 5}}>
                    <TouchableOpacity style={styles.btnPrimarySmall} onPress={() => acceptChallenge(c.id)}><Text style={styles.btnText}>Accepter</Text></TouchableOpacity>
                    <TouchableOpacity style={styles.btnDangerSmall} onPress={() => rejectChallenge(c.id)}><Text style={styles.btnText}>Refuser</Text></TouchableOpacity>
                  </View>
                </View>
              ))}
            </View>
          )}

          {games.length > 0 && (
            <View style={styles.card}>
              <Text style={styles.subtitle}>Parties en cours</Text>
              {games.map(g => {
                const opponent = g.playerX === user.name ? g.playerY : g.playerX;
                const isMyTurn = (g.turn === 'X' && g.playerX === user.name) || (g.turn === 'Y' && g.playerY === user.name);
                return (
                  <TouchableOpacity key={g.id} style={styles.row} onPress={() => { setCurrentGameId(g.id); setView('game'); }}>
                    <Text style={styles.textBlack}>Contre {opponent}</Text>
                    {g.phase === 'ended' ? (
                       <Text style={{color: '#9932CC', fontWeight: 'bold'}}>Terminé (Voyant)</Text>
                    ) : (
                       <Text style={{color: isMyTurn ? 'green' : 'gray', fontWeight: 'bold'}}>{isMyTurn ? 'À vous !' : 'En attente'}</Text>
                    )}
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          <View style={styles.card}>
            <Text style={styles.subtitle}>Joueurs Inscrits</Text>
            {players.filter(p => p.name !== user.name).map(p => (
              <View key={p.name} style={styles.row}>
                <Text style={styles.textBlack}>{`${p.isOnline ? '🟢' : '⚪'} ${p.name}`}</Text>
                <TouchableOpacity 
                  style={p.status === 'in_game' ? styles.btnDisabled : styles.btnSecondarySmall} 
                  onPress={() => sendChallenge(p.name)}
                  disabled={p.status === 'in_game'}
                >
                  <Text style={styles.btnText}>{p.status === 'in_game' ? 'En partie' : 'Défier'}</Text>
                </TouchableOpacity>
              </View>
            ))}
          </View>
        </ScrollView>
      </View>
    );
  };

  const renderGame = () => {
    const game = games.find(g => g.id === currentGameId);
    if (!game) { setView('lobby'); return null; }
    
    const opponent = game.playerX === user.name ? game.playerY : game.playerX;
    const isMyTurn = (game.turn === 'X' && game.playerX === user.name) || (game.turn === 'Y' && game.playerY === user.name);
    
    const whoChoseNumber = game.turn === 'X' ? game.playerX : game.playerY;
    const whoAnswers = game.turn === 'X' ? game.playerY : game.playerX;
    
    const isMeWhoChose = whoChoseNumber === user.name;
    const isMeWhoAnswers = whoAnswers === user.name;

    // Calcul du thermomètre d'alchimie
    let currentScore = 50;
    if (game.history && game.history.length > 0) {
      let tot = 0; let max = 0;
      game.history.forEach(h => { tot += h.score; max += 5; });
      currentScore = Math.round((tot / max) * 100);
    }
    const heartColor = currentScore >= 70 ? '#ff4757' : (currentScore >= 40 ? '#ff6b81' : '#747d8c');
    const heartScale = currentScore >= 70 ? heartbeatAnim : 1;

    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity style={styles.btnOutline} onPress={() => setView('lobby')}><Text style={styles.btnOutlineText}>Retour</Text></TouchableOpacity>
          <View style={{flexDirection: 'row', alignItems: 'center', gap: 10}}>
            <Animated.Text style={{fontSize: 24, transform: [{scale: heartScale}]}}>
              <Text style={{color: heartColor}}>❤</Text>
            </Animated.Text>
            <Text style={styles.title}>VS {opponent}</Text>
          </View>
        </View>

        {/* Modal de notation */}
        <Modal transparent={true} visible={showStarModal} animationType="fade">
          <View style={styles.modalOverlay}>
            <View style={styles.modalContent}>
              <Text style={styles.textBlack}>Comment évaluez-vous cette réponse ?</Text>
              <View style={{flexDirection: 'row', marginTop: 15}}>
                {[1, 2, 3, 4, 5].map(star => (
                  <TouchableOpacity key={star} onPress={() => {
                    playTurnValidate(game.id, pendingValidationAction, star);
                    setShowStarModal(false);
                  }}>
                    <Text style={{fontSize: 40}}>⭐</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          </View>
        </Modal>

        {/* Modal Demande de détails */}
        <Modal transparent={true} visible={showDetailsModal} animationType="slide">
          <View style={styles.modalOverlay}>
            <View style={styles.modalContent}>
              <Text style={styles.textBlack}>Précisez ce que vous souhaitez savoir :</Text>
              <TextInput 
                style={[styles.input, {height: 80, textAlignVertical: 'top', marginTop: 10}]} 
                multiline 
                placeholder="Ex: Sois plus précis sur la date..." 
                value={detailsText} 
                onChangeText={setDetailsText} 
              />
              <View style={{flexDirection: 'row', gap: 10, marginTop: 15}}>
                <TouchableOpacity style={styles.btnSecondarySmall} onPress={() => setShowDetailsModal(false)}>
                  <Text style={styles.btnText}>Annuler</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.btnPrimarySmall} onPress={() => {
                  playTurnValidate(game.id, 'details', null, detailsText);
                  setShowDetailsModal(false);
                }}>
                  <Text style={styles.btnText}>Envoyer la demande</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>

        <ScrollView 
          style={{width: '100%', flex: 1}}
          contentContainerStyle={{paddingBottom: 100}}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.card}>
            {game.phase !== 'ended' && (
              <View style={{flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10}}>
                <Text style={styles.subtitle}>{isMyTurn ? "C'est votre tour !" : `Au tour de ${opponent}...`}</Text>
                <TouchableOpacity style={styles.btnVoyantSmall} onPress={() => callVoyant(game.id)}>
                  <Text style={{color: 'white', fontWeight: 'bold'}}>🔮 Voyant</Text>
                </TouchableOpacity>
              </View>
            )}

            {game.lastAIComment && game.phase !== 'ended' && (
              <View style={styles.aiCommentBox}>
                <Text style={{color: '#9932CC', fontWeight: 'bold', fontSize: 13}}>🔮 Commentaire de l'IA :</Text>
                <Text style={{color: 'black', fontStyle: 'italic'}}>{game.lastAIComment}</Text>
              </View>
            )}

            {game.phase === 'choose' && isMyTurn && (
              <View>
                <Text style={styles.textBlack}>Choisissez un numéro entre 1 et {totalQuestions} pour la question mystère :</Text>
                <TextInput style={styles.input} keyboardType="number-pad" placeholder="Numéro" value={selectedNumber} onChangeText={setSelectedNumber} />
                <TouchableOpacity style={styles.btnPrimary} onPress={() => playTurnChoose(game.id, selectedNumber)}>
                  <Text style={styles.btnText}>Valider le numéro</Text>
                </TouchableOpacity>
              </View>
            )}
            
            {game.phase === 'choose' && !isMyTurn && (
              <Text style={styles.textBlack}>{opponent} réfléchit à un numéro...</Text>
            )}

            {game.phase === 'answer' && (
              <View>
                <Text style={styles.textBlack}>La question choisie par {whoChoseNumber} :</Text>
                <Text style={{fontSize: 18, fontStyle: 'italic', marginVertical: 15, color: '#FF3366', fontWeight: 'bold'}}>{game.currentQuestion?.question}</Text>
                
                {game.validationFeedback && (
                  <View style={{backgroundColor: '#FFE4E1', padding: 10, borderRadius: 5, marginBottom: 15, borderWidth: 1, borderColor: '#FF3366'}}>
                    <Text style={{color: '#FF3366', fontWeight: 'bold'}}>{game.validationFeedback}</Text>
                  </View>
                )}

                {isMeWhoAnswers ? (
                  <View>
                    <TextInput style={[styles.input, {height: 80, textAlignVertical: 'top'}]} multiline placeholder="Votre réponse honnête..." value={answerText} onChangeText={setAnswerText} />
                    <TouchableOpacity style={styles.btnPrimary} onPress={() => playTurnAnswer(game.id, answerText)}>
                      <Text style={styles.btnText}>Envoyer la réponse</Text>
                    </TouchableOpacity>
                    
                    {game.jokers && game.jokers[user.name] && (
                      <View style={{flexDirection: 'row', justifyContent: 'space-between', marginTop: 20, gap: 10}}>
                        <TouchableOpacity 
                          style={[styles.btnOutline, {flex: 1, borderColor: game.jokers[user.name].esquive > 0 ? '#3498db' : '#ccc'}]} 
                          onPress={() => game.jokers[user.name].esquive > 0 && ws.current.send(JSON.stringify({ type: 'play_turn_joker', gameId: game.id, jokerType: 'esquive' }))}
                          disabled={game.jokers[user.name].esquive <= 0}
                        >
                          <Text style={{textAlign: 'center', color: game.jokers[user.name].esquive > 0 ? '#3498db' : '#ccc'}}>🃏 Esquive ({game.jokers[user.name].esquive})</Text>
                        </TouchableOpacity>
                        
                        <TouchableOpacity 
                          style={[styles.btnOutline, {flex: 1, borderColor: game.jokers[user.name].miroir > 0 ? '#e74c3c' : '#ccc'}]} 
                          onPress={() => game.jokers[user.name].miroir > 0 && ws.current.send(JSON.stringify({ type: 'play_turn_joker', gameId: game.id, jokerType: 'miroir' }))}
                          disabled={game.jokers[user.name].miroir <= 0}
                        >
                          <Text style={{textAlign: 'center', color: game.jokers[user.name].miroir > 0 ? '#e74c3c' : '#ccc'}}>🪞 Miroir ({game.jokers[user.name].miroir})</Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                ) : (
                  <Text style={styles.textBlack}>{opponent} est en train de rédiger sa réponse...</Text>
                )}
              </View>
            )}

            {game.phase === 'validate' && (
              <View>
                <Text style={styles.textBlack}>Question : {game.currentQuestion?.question}</Text>
                <Text style={styles.textBlack}>Réponse de {whoAnswers} :</Text>
                <ScrollView style={{maxHeight: 250, backgroundColor: '#f0f0f0', borderRadius: 5, marginVertical: 10}} nestedScrollEnabled={true}>
                  <Text style={{fontSize: 16, padding: 10, color: 'black'}}>{game.currentAnswer}</Text>
                </ScrollView>
                
                {isMeWhoChose ? (
                  <View style={{gap: 10, marginTop: 10}}>
                    <TouchableOpacity style={styles.btnPrimary} onPress={() => {
                      setPendingValidationAction('valid');
                      setShowStarModal(true);
                    }}><Text style={styles.btnText}>✅ Valider la réponse</Text></TouchableOpacity>
                    <TouchableOpacity style={styles.btnSecondary} onPress={() => {
                      setDetailsText('');
                      setShowDetailsModal(true);
                    }}><Text style={styles.btnText}>🔍 Demander plus de détails</Text></TouchableOpacity>
                    <TouchableOpacity style={styles.btnDanger} onPress={() => playTurnValidate(game.id, 'reject')}><Text style={styles.btnText}>❌ Refuser (Hors sujet)</Text></TouchableOpacity>
                  </View>
                ) : (
                  <Text style={styles.textBlack}>En attente de la validation de {opponent}...</Text>
                )}
              </View>
            )}

            {game.phase === 'interrogation' && (
              <View>
                <Text style={[styles.title, {color: '#9932CC', fontSize: 20}]}>L'Interrogatoire Secret</Text>
                <Text style={{color: 'red', fontWeight: 'bold', marginBottom: 15}}>🔒 100% Secret. {opponent} ne verra JAMAIS vos réponses.</Text>
                
                {game.interrogationAnswers && game.interrogationAnswers[user.name] && game.interrogationAnswers[user.name].answers ? (
                  <Text style={styles.textBlack}>Vos confidences sont scellées. En attente de {opponent}...</Text>
                ) : (
                  <View>
                    {game.interrogationQuestions && game.interrogationQuestions.length > 0 ? (
                      <View>
                        {currentInterrogationIndex < game.interrogationQuestions.length ? (
                          <View>
                            <Text style={[styles.textBlack, {fontWeight: 'bold', fontSize: 16}]}>
                              Question {currentInterrogationIndex + 1}/{game.interrogationQuestions.length} :
                            </Text>
                            <Text style={[styles.textBlack, {marginBottom: 10, fontSize: 18}]}>
                              {game.interrogationQuestions[currentInterrogationIndex]}
                            </Text>
                            <TextInput 
                              style={[styles.input, {height: 80, textAlignVertical: 'top'}]} 
                              multiline 
                              placeholder="Soyez honnête..." 
                              value={interrogationAnswersLocal[currentInterrogationIndex]} 
                              onChangeText={val => {
                                const newAnswers = [...interrogationAnswersLocal];
                                newAnswers[currentInterrogationIndex] = val;
                                setInterrogationAnswersLocal(newAnswers);
                              }} 
                            />
                            <TouchableOpacity style={styles.btnPrimary} onPress={() => {
                              if (currentInterrogationIndex < game.interrogationQuestions.length - 1) {
                                setCurrentInterrogationIndex(currentInterrogationIndex + 1);
                              } else {
                                setCurrentInterrogationIndex(99); // Passe à l'étape finale
                              }
                            }}>
                              <Text style={styles.btnText}>Suivant</Text>
                            </TouchableOpacity>
                          </View>
                        ) : (
                          <View>
                            <Text style={[styles.textBlack, {fontWeight: 'bold', fontSize: 16, marginBottom: 10}]}>
                              Un dernier commentaire libre pour le Voyant sur votre vision de l'autre ? (Facultatif)
                            </Text>
                            <TextInput 
                              style={[styles.input, {height: 80, textAlignVertical: 'top'}]} 
                              multiline 
                              placeholder="Ex: Je le trouve drôle mais un peu mystérieux..." 
                              value={interrogationCommentLocal} 
                              onChangeText={setInterrogationCommentLocal} 
                            />
                            <TouchableOpacity style={[styles.btnPrimary, {backgroundColor: '#9932CC'}]} onPress={() => {
                              ws.current.send(JSON.stringify({ 
                                type: 'play_turn_interrogation_answer', 
                                gameId: game.id, 
                                answers: interrogationAnswersLocal,
                                freeComment: interrogationCommentLocal
                              }));
                            }}>
                              <Text style={styles.btnText}>🔮 Sceller et Consulter le Voyant</Text>
                            </TouchableOpacity>
                          </View>
                        )}
                      </View>
                    ) : (
                      <Text style={styles.textBlack}>Le voyant prépare ses questions...</Text>
                    )}
                  </View>
                )}
              </View>
            )}

            {game.phase === 'ended' && (
              <View style={{alignItems: 'center'}}>
                <Text style={{fontSize: 60, fontWeight: 'bold', color: '#9932CC'}}>{game.compatibilityScore}%</Text>
                <Text style={{fontSize: 18, color: '#333', fontWeight: 'bold', marginBottom: 20}}>Compatibilité globale</Text>
                
                <View style={[styles.aiCommentBox, {width: '100%', padding: 20}]}>
                  <Text style={{color: '#9932CC', fontWeight: 'bold', fontSize: 16, marginBottom: 10}}>🔮 Le Verdict du Voyant (IA)</Text>
                  <ScrollView style={{maxHeight: 250}} nestedScrollEnabled={true}>
                    <Text style={{color: 'black', fontSize: 15, lineHeight: 22}}>{game.aiVerdict || "Les astres sont en train de calculer votre avenir..."}</Text>
                  </ScrollView>
                </View>

                {game.icebreakerMessage && (
                  <TouchableOpacity 
                    style={[styles.btnOutline, {marginTop: 15, width: '100%', borderColor: '#25D366'}]} 
                    onPress={() => Linking.openURL(`whatsapp://send?text=${encodeURIComponent(game.icebreakerMessage)}`)}
                  >
                    <Text style={{color: '#25D366', fontWeight: 'bold', textAlign: 'center'}}>💬 Briser la glace (WhatsApp)</Text>
                  </TouchableOpacity>
                )}
                
                <TouchableOpacity style={[styles.btnPrimary, {marginTop: 20, width: '100%'}]} onPress={() => ws.current.send(JSON.stringify({ type: 'leave_game', gameId: game.id }))}>
                  <Text style={styles.btnText}>Retourner au Lobby</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </ScrollView>
      </View>
    );
  };

  const renderAdmin = () => {
    if (!adminData) return <View style={styles.container}><Text>Chargement...</Text></View>;
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.title}>Panneau Admin</Text>
          <TouchableOpacity style={styles.btnLogout} onPress={logout}><Text style={styles.btnText}>Déconnexion</Text></TouchableOpacity>
        </View>
        <TouchableOpacity style={[styles.btnOutline, {marginBottom: 20}]} onPress={() => setView('lobby')}><Text style={styles.btnOutlineText}>Jouer (Aller au Lobby)</Text></TouchableOpacity>
        
        <ScrollView style={{width: '100%'}}>
          {adminData.aiErrors && adminData.aiErrors.length > 0 && (
            <View style={styles.card}>
              <Text style={styles.subtitle}>Erreurs IA (Débogage)</Text>
              {adminData.aiErrors.map((err, i) => (
                <Text key={i} style={{color: 'red', fontSize: 12, marginBottom: 5}}>{err}</Text>
              ))}
              <TouchableOpacity style={styles.btnDangerSmall} onPress={() => ws.current.send(JSON.stringify({ type: 'admin_clear_ai_errors' }))}>
                <Text style={styles.btnText}>Effacer les erreurs</Text>
              </TouchableOpacity>
            </View>
          )}

          <View style={styles.card}>
            <Text style={styles.subtitle}>Demandes en attente</Text>
            {adminData.pendingRequests.length === 0 && <Text style={styles.textBlack}>Aucune demande.</Text>}
            {adminData.pendingRequests.map(req => (
              <View key={req.id} style={{borderBottomWidth: 1, borderColor: '#ddd', paddingBottom: 10, marginBottom: 10}}>
                <Text style={styles.textBlack}>Nom : <Text style={{fontWeight:'bold'}}>{req.name}</Text></Text>
                <Text style={styles.textBlack}>WhatsApp : {req.phone}</Text>
                <View style={{flexDirection: 'row', gap: 10, marginTop: 10}}>
                  <TouchableOpacity style={styles.btnPrimarySmall} onPress={() => adminApprove(req.id)}><Text style={styles.btnText}>Approuver</Text></TouchableOpacity>
                  <TouchableOpacity style={styles.btnDangerSmall} onPress={() => adminReject(req.id)}><Text style={styles.btnText}>Refuser</Text></TouchableOpacity>
                </View>
              </View>
            ))}
          </View>
          <View style={styles.card}>
            <Text style={styles.subtitle}>Joueurs inscrits</Text>
            {adminData.users.filter(u => u.name !== 'Charles').map(u => (
               <View key={u.name} style={styles.row}>
                 <Text style={styles.textBlack}>{u.name}</Text>
                 <TouchableOpacity style={styles.btnDangerSmall} onPress={() => {
                    ws.current.send(JSON.stringify({ type: 'admin_delete_user', name: u.name }));
                 }}><Text style={styles.btnText}>Suppr.</Text></TouchableOpacity>
               </View>
            ))}
          </View>
        </ScrollView>
      </View>
    );
  };

  return (
    <KeyboardAvoidingView 
      style={{flex: 1, backgroundColor: '#1E1E2E'}} 
      behavior={Platform.OS === 'ios' ? 'padding' : 'padding'}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 20}
    >
      {view === 'login' && renderLogin()}
      {view === 'lobby' && renderLobby()}
      {view === 'admin' && renderAdmin()}
      {view === 'game' && renderGame()}

      <Modal visible={showTutorial} animationType="slide" transparent={true}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, {width: '90%', maxHeight: '80%'}]}>
            <Text style={{fontSize: 22, fontWeight: 'bold', color: '#FF3366', marginBottom: 15}}>Nouveautés (V2) 🎉</Text>
            <ScrollView style={{width: '100%'}}>
              <Text style={{fontSize: 16, fontWeight: 'bold', marginTop: 10}}>🃏 Les Jokers</Text>
              <Text style={styles.textBlack}>Pendant le jeu, vous disposez de 2 jokers utilisables 1 seule fois :</Text>
              <Text style={styles.textBlack}>- <Text style={{fontWeight: 'bold', color: '#3498db'}}>Esquive</Text> : Passez une question trop intime.</Text>
              <Text style={styles.textBlack}>- <Text style={{fontWeight: 'bold', color: '#e74c3c'}}>Miroir</Text> : Obligez l'autre à répondre à la question à votre place.</Text>

              <Text style={{fontSize: 16, fontWeight: 'bold', marginTop: 15}}>❤️ Thermomètre d'Alchimie</Text>
              <Text style={styles.textBlack}>Observez le cœur en haut de l'écran. S'il devient rouge vif et bat fort, c'est que la compatibilité est excellente !</Text>

              <Text style={{fontSize: 16, fontWeight: 'bold', marginTop: 15}}>🔮 L'Interrogatoire Secret</Text>
              <Text style={styles.textBlack}>À la fin du jeu, l'IA vous posera quelques questions en privé sur l'autre joueur. Soyez 100% honnête, l'autre ne verra jamais vos réponses. Elles orienteront la prédiction magique finale.</Text>
            </ScrollView>
            <TouchableOpacity style={[styles.btnPrimary, {marginTop: 20, width: '100%'}]} onPress={() => {
              setShowTutorial(false);
              AsyncStorage.setItem('hasSeenTutorialV2', 'true');
            }}>
              <Text style={styles.btnText}>J'ai compris, fermer</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <Modal visible={showGraceModal} animationType="fade" transparent={true}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, {width: '80%'}]}>
            <Text style={{fontSize: 24, fontWeight: 'bold', color: '#FF3366', textAlign: 'center'}}>Désolé !</Text>
          </View>
        </View>
      </Modal>
    </KeyboardAvoidingView>
  );
}

async function registerForPushNotificationsAsync() {
  let token;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'default',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#FF231F7C',
    });
  }

  if (Device.isDevice) {
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== 'granted') return;
    try {
      const projectId = Constants?.expoConfig?.extra?.eas?.projectId ?? Constants?.easConfig?.projectId;
      token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    } catch (e) { console.log(e); }
  }
  return token;
}

const styles = StyleSheet.create({
  container: { flex: 1, padding: 20, paddingTop: 60, alignItems: 'center' },
  header: { flexDirection: 'row', justifyContent: 'space-between', width: '100%', alignItems: 'center', marginBottom: 20 },
  title: { fontSize: 28, fontWeight: 'bold', color: '#FF3366', marginBottom: 20 },
  subtitle: { fontSize: 20, fontWeight: 'bold', color: '#333', marginBottom: 15 },
  card: { backgroundColor: 'white', width: '100%', padding: 20, borderRadius: 15, marginBottom: 20, elevation: 5 },
  input: { borderWidth: 1, borderColor: '#ddd', padding: 12, borderRadius: 8, marginBottom: 15, color: 'black' },
  textBlack: { color: 'black', fontSize: 16 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderBottomWidth: 1, borderColor: '#eee', paddingVertical: 12 },
  
  btnPrimary: { backgroundColor: '#FF3366', padding: 15, borderRadius: 8, alignItems: 'center' },
  btnSecondary: { backgroundColor: '#333', padding: 15, borderRadius: 8, alignItems: 'center' },
  btnOutline: { borderWidth: 1, borderColor: '#FF3366', padding: 10, borderRadius: 8, alignItems: 'center' },
  btnLogout: { backgroundColor: '#333', padding: 10, borderRadius: 8 },
  btnDanger: { backgroundColor: '#FF3B30', padding: 15, borderRadius: 8, alignItems: 'center' },
  
  btnPrimarySmall: { backgroundColor: '#FF3366', padding: 8, borderRadius: 6 },
  btnSecondarySmall: { backgroundColor: '#333', padding: 8, borderRadius: 6 },
  btnDangerSmall: { backgroundColor: '#FF3B30', padding: 8, borderRadius: 6 },
  btnDisabled: { backgroundColor: '#ccc', padding: 8, borderRadius: 6 },
  
  btnVoyantSmall: { backgroundColor: '#9932CC', padding: 8, borderRadius: 6 },
  
  btnText: { color: 'white', fontWeight: 'bold' },
  btnOutlineText: { color: '#FF3366', fontWeight: 'bold' },

  aiCommentBox: { backgroundColor: '#E6E6FA', padding: 15, borderRadius: 8, marginBottom: 15, borderWidth: 1, borderColor: '#DDA0DD' },
  
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center' },
  modalContent: { backgroundColor: 'white', padding: 25, borderRadius: 15, alignItems: 'center', width: '80%' }
});
