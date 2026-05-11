/**
 * CrusaderNet Lobby Server
 * 
 * Manages player accounts, game rooms, global chat, and game coordination.
 * Connects to Supabase for persistence and communicates with the relay server.
 * 
 * All client communication happens over WebSocket using JSON messages.
 * See the protocol definition in the plan document.
 */

const http = require('http');
const { WebSocketServer } = require('ws');
const { createClient } = require('@supabase/supabase-js');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');

// ─── Configuration ───

const PORT = parseInt(process.env.PORT) || 3000;
const SUPABASE_URL = process.env.SUPABASE_URL || '';
const SUPABASE_KEY = process.env.SUPABASE_KEY || ''; // Use service_role key
const RELAY_URL = process.env.RELAY_URL || 'ws://localhost:4000';
const BCRYPT_ROUNDS = 10;
const MAX_CHAT_HISTORY = 200;
const MAX_MESSAGE_LENGTH = 500;
const PING_INTERVAL = 30000; // 30s keepalive

// ─── Supabase Client ───

let supabase = null;
if (SUPABASE_URL && SUPABASE_KEY) {
  supabase = createClient(SUPABASE_URL, SUPABASE_KEY);
  console.log('[LOBBY] Supabase connected');
} else {
  console.warn('[LOBBY] WARNING: No Supabase credentials. Running in memory-only mode.');
}

// ─── In-Memory State (supplements DB for real-time) ───

const connectedPlayers = new Map(); // ws → playerState
const playerSockets = new Map();    // playerId → ws
const rooms = new Map();            // roomId → room object
const chatHistory = [];             // Last N messages
const memoryPlayers = new Map();    // username → player (memory-only mode)
const memoryFriendships = [];       // { id, requesterId, addresseeId, status }
const memoryInvites = [];           // { id, roomId, fromId, toId, status }

// ─── Relay State (Merged) ───
const relayChannels = new Map();     // channelId → Set of sockets
const relaySocketState = new WeakMap(); // socket → { channelId, joined, ip }
const MAX_RELAY_CHANNEL_SIZE = 8;

// Avatar presets
const AVATARS = ['knight','king','archer','wizard','shield','dragon','castle','sword','crown','helmet'];

function generateTag(username) {
  const num = String(Math.floor(1000 + Math.random() * 9000));
  return username + '#' + num;
}

// ─── HTTP Server ───

const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url === '/health') {
    const stats = {
      status: 'ok',
      service: 'crusadernet-lobby',
      players: connectedPlayers.size,
      rooms: rooms.size,
      uptime: Math.floor(process.uptime()),
    };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(stats));
  } else {
    res.writeHead(404);
    res.end('Not Found');
  }
});

// ─── WebSocket Server ───

const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url || '/', `http://${request.headers.host}`);
  if (url.pathname === '/relay') {
    wss.handleUpgrade(request, socket, head, (ws) => {
      handleRelayConnection(ws, request);
    });
  } else {
    wss.handleUpgrade(request, socket, head, (ws) => {
      handleLobbyConnection(ws, request);
    });
  }
});

function handleLobbyConnection(ws, req) {
  const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  console.log(`[LOBBY] New connection from ${clientIp}`);

  ws.isAlive = true;
  connectedPlayers.set(ws, {
    playerId: null, username: null, natType: 'unknown', roomId: null,
    displayName: null, realName: null, userTag: null, avatar: 'knight',
  });

  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', async (data) => {
    try {
      const msg = JSON.parse(data.toString());
      await handleMessage(ws, msg);
    } catch (err) {
      console.error('[LOBBY] Message error:', err.message);
      send(ws, { type: 'error', message: 'Invalid message format' });
    }
  });

  ws.on('close', () => handleDisconnect(ws));
  ws.on('error', (err) => console.error('[LOBBY] WS error:', err.message));
}

// ─── Keepalive Ping ───

const pingInterval = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, PING_INTERVAL);

wss.on('close', () => clearInterval(pingInterval));

// ─── Message Handler ───

async function handleMessage(ws, msg) {
  const state = connectedPlayers.get(ws);
  if (!state) return;

  switch (msg.type) {
    case 'register':
      await handleRegister(ws, msg);
      break;

    case 'login':
      await handleLogin(ws, msg);
      break;

    case 'create_room':
      await handleCreateRoom(ws, msg);
      break;

    case 'join_room':
      await handleJoinRoom(ws, msg);
      break;

    case 'leave_room':
      await handleLeaveRoom(ws);
      break;

    case 'start_game':
      await handleStartGame(ws);
      break;

    case 'chat':
      await handleChat(ws, msg);
      break;

    case 'room_chat':
      await handleRoomChat(ws, msg);
      break;

    case 'ping':
      send(ws, { type: 'pong', serverTime: Date.now() });
      break;

    case 'set_nat_type':
      if (state.playerId && (msg.natType === 'open' || msg.natType === 'relay')) {
        state.natType = msg.natType;
        if (supabase) {
          await supabase.from('players').update({ nat_type: msg.natType }).eq('id', state.playerId);
        }
      }
      break;

    case 'update_profile':
      await handleUpdateProfile(ws, msg);
      break;

    case 'search_users':
      await handleSearchUsers(ws, msg);
      break;

    case 'send_friend_request':
      await handleSendFriendRequest(ws, msg);
      break;

    case 'accept_friend_request':
      await handleAcceptFriendRequest(ws, msg);
      break;

    case 'decline_friend_request':
      await handleDeclineFriendRequest(ws, msg);
      break;

    case 'remove_friend':
      await handleRemoveFriend(ws, msg);
      break;

    case 'invite_to_room':
      await handleInviteToRoom(ws, msg);
      break;

    case 'accept_invite':
      await handleAcceptInvite(ws, msg);
      break;

    default:
      send(ws, { type: 'error', message: `Unknown message type: ${msg.type}` });
  }
}

// ─── Auth Handlers ───

async function handleRegister(ws, msg) {
  const { username, password } = msg;

  if (!username || !password) {
    return send(ws, { type: 'register_fail', reason: 'Username and password are required' });
  }
  if (username.length < 3 || username.length > 20) {
    return send(ws, { type: 'register_fail', reason: 'Username must be 3-20 characters' });
  }
  if (!/^[a-zA-Z0-9_]+$/.test(username)) {
    return send(ws, { type: 'register_fail', reason: 'Username can only contain letters, numbers, and underscores' });
  }
  if (password.length < 6) {
    return send(ws, { type: 'register_fail', reason: 'Password must be at least 6 characters' });
  }

  try {
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    const userTag = generateTag(username);

    if (supabase) {
      const { data: existing } = await supabase.from('players').select('id').eq('username', username).single();
      if (existing) return send(ws, { type: 'register_fail', reason: 'Username already taken' });

      const { error } = await supabase.from('players').insert({
        username, password_hash: passwordHash, user_tag: userTag,
        display_name: username, avatar: 'knight',
      });
      if (error) throw error;
    } else {
      if (memoryPlayers.has(username)) {
        return send(ws, { type: 'register_fail', reason: 'Username already taken' });
      }
      memoryPlayers.set(username, {
        id: uuidv4(), username, passwordHash, userTag,
        displayName: username, realName: '', avatar: 'knight',
      });
    }

    send(ws, { type: 'register_ok', message: `Account created! Your tag is ${userTag}` });
    console.log(`[LOBBY] Registered: ${username} (${userTag})`);
  } catch (err) {
    console.error('[LOBBY] Registration error:', err);
    send(ws, { type: 'register_fail', reason: 'Registration failed.' });
  }
}

async function handleLogin(ws, msg) {
  const { username, password } = msg;
  const state = connectedPlayers.get(ws);
  if (!state) return;

  if (!username || !password) {
    return send(ws, { type: 'login_fail', reason: 'Username and password are required' });
  }

  // Kick duplicate connections
  for (const [otherWs, otherState] of connectedPlayers) {
    if (otherState.username === username && otherWs !== ws) {
      send(otherWs, { type: 'error', message: 'Logged in from another location' });
      otherWs.close();
    }
  }

  try {
    let playerData;

    if (supabase) {
      const { data: player } = await supabase.from('players').select('*').eq('username', username).single();
      if (!player) return send(ws, { type: 'login_fail', reason: 'Invalid username or password' });
      const valid = await bcrypt.compare(password, player.password_hash);
      if (!valid) return send(ws, { type: 'login_fail', reason: 'Invalid username or password' });
      await supabase.from('players').update({ is_online: true, last_seen: new Date().toISOString() }).eq('id', player.id);
      playerData = {
        id: player.id, username: player.username, userTag: player.user_tag,
        displayName: player.display_name || player.username,
        realName: player.real_name || '', avatar: player.avatar || 'knight',
        natType: player.nat_type || 'unknown',
      };
    } else {
      // Memory-only mode
      let mp = memoryPlayers.get(username);
      if (!mp) {
        // Auto-create for easy local testing
        mp = { id: uuidv4(), username, passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS),
          userTag: generateTag(username), displayName: username, realName: '', avatar: 'knight' };
        memoryPlayers.set(username, mp);
      } else {
        const valid = await bcrypt.compare(password, mp.passwordHash);
        if (!valid) return send(ws, { type: 'login_fail', reason: 'Invalid username or password' });
      }
      playerData = {
        id: mp.id, username: mp.username, userTag: mp.userTag,
        displayName: mp.displayName, realName: mp.realName,
        avatar: mp.avatar, natType: 'unknown',
      };
    }

    // Set state
    state.playerId = playerData.id;
    state.username = playerData.username;
    state.userTag = playerData.userTag;
    state.displayName = playerData.displayName;
    state.realName = playerData.realName;
    state.avatar = playerData.avatar;
    state.natType = playerData.natType;
    playerSockets.set(playerData.id, ws);

    send(ws, { type: 'login_ok', ...playerData });
    console.log(`[LOBBY] Logged in: ${username} (${playerData.userTag}) [id: ${playerData.id}]`);

    send(ws, { type: 'room_list', rooms: getPublicRoomList() });
    send(ws, { type: 'chat_history', messages: chatHistory.slice(-50) });
    sendFriendList(ws, state);
    broadcastPlayerCount();
    notifyFriendsOnline(state, true);

  } catch (err) {
    console.error('[LOBBY] Login error:', err);
    send(ws, { type: 'login_fail', reason: 'Login failed. Please try again.' });
  }
}

// ─── Room Handlers ───

async function handleCreateRoom(ws, msg) {
  const state = connectedPlayers.get(ws);
  if (!state || !state.playerId) return send(ws, { type: 'error', message: 'Not logged in' });
  if (state.roomId) return send(ws, { type: 'error', message: 'Already in a room. Leave first.' });

  const { name, maxPlayers, password } = msg;

  if (!name || name.length < 1 || name.length > 40) {
    return send(ws, { type: 'error', message: 'Room name must be 1-40 characters' });
  }

  const roomId = uuidv4();
  const channelId = uuidv4().replace(/-/g, '').slice(0, 12);
  const passwordHash = password ? await bcrypt.hash(password, BCRYPT_ROUNDS) : null;
  const clampedMax = Math.min(Math.max(parseInt(maxPlayers) || 4, 2), 8);

  const room = {
    id: roomId, name: name.trim(), hostId: state.playerId,
    hostName: state.displayName || state.username,
    maxPlayers: clampedMax, currentPlayers: 1, hasPassword: !!password,
    status: 'open', relayChannelId: channelId, passwordHash,
    members: [{ playerId: state.playerId, username: state.displayName || state.username, avatar: state.avatar }],
    createdAt: new Date().toISOString(),
  };

  rooms.set(roomId, room);
  state.roomId = roomId;

  if (supabase) {
    try {
      await supabase.from('rooms').insert({
        id: roomId, name: room.name, host_id: state.playerId,
        max_players: clampedMax, current_players: 1,
        password_hash: passwordHash, status: 'open', relay_channel_id: channelId,
      });
      await supabase.from('room_members').insert({ room_id: roomId, player_id: state.playerId });
    } catch (err) {
      console.error('[LOBBY] Room creation DB error:', err);
    }
  }

  console.log(`[LOBBY] Room created: "${room.name}" by ${state.username}`);
  send(ws, { type: 'room_joined', room: getPublicRoom(room) });
  broadcastRoomList();
}

async function handleJoinRoom(ws, msg) {
  const state = connectedPlayers.get(ws);
  if (!state.playerId) return send(ws, { type: 'error', message: 'Not logged in' });
  if (state.roomId) return send(ws, { type: 'error', message: 'Already in a room. Leave first.' });

  const { roomId, password } = msg;
  const room = rooms.get(roomId);

  if (!room) return send(ws, { type: 'error', message: 'Room not found' });
  if (room.status !== 'open') return send(ws, { type: 'error', message: 'Room is not open' });
  if (room.currentPlayers >= room.maxPlayers) return send(ws, { type: 'error', message: 'Room is full' });

  // Check password
  if (room.passwordHash) {
    if (!password) return send(ws, { type: 'error', message: 'Room requires a password' });
    const valid = await bcrypt.compare(password, room.passwordHash);
    if (!valid) return send(ws, { type: 'error', message: 'Incorrect room password' });
  }

  // Add to room
  room.members.push({ playerId: state.playerId, username: state.username });
  room.currentPlayers = room.members.length;
  state.roomId = roomId;

  // Persist to DB
  if (supabase) {
    try {
      await supabase.from('room_members').insert({ room_id: roomId, player_id: state.playerId });
      await supabase.from('rooms').update({ current_players: room.currentPlayers }).eq('id', roomId);
    } catch (err) {
      console.error('[LOBBY] Join room DB error:', err);
    }
  }

  console.log(`[LOBBY] ${state.username} joined room "${room.name}"`);

  // Send room details to joiner
  send(ws, { type: 'room_joined', room: getPublicRoom(room) });

  // Notify other room members
  broadcastToRoom(roomId, {
    type: 'player_joined_room',
    roomId,
    player: { playerId: state.playerId, username: state.username },
  }, ws);

  // Broadcast updated room list
  broadcastRoomList();
}

async function handleLeaveRoom(ws) {
  const state = connectedPlayers.get(ws);
  if (!state.playerId || !state.roomId) return;

  const roomId = state.roomId;
  const room = rooms.get(roomId);
  if (!room) {
    state.roomId = null;
    return;
  }

  // Remove from room
  room.members = room.members.filter(m => m.playerId !== state.playerId);
  room.currentPlayers = room.members.length;

  // If host left, or room empty, close the room
  if (room.currentPlayers === 0 || state.playerId === room.hostId) {
    // Notify remaining members
    broadcastToRoom(roomId, { type: 'room_closed', roomId, reason: 'Host left the room' });

    // Remove all members from the room
    for (const member of room.members) {
      const memberState = findPlayerState(member.playerId);
      if (memberState) memberState.roomId = null;
    }

    rooms.delete(roomId);

    // Clean up DB
    if (supabase) {
      try {
        await supabase.from('room_members').delete().eq('room_id', roomId);
        await supabase.from('rooms').delete().eq('id', roomId);
      } catch (err) {
        console.error('[LOBBY] Room cleanup DB error:', err);
      }
    }

    console.log(`[LOBBY] Room "${room.name}" closed (host left)`);
  } else {
    // Persist to DB
    if (supabase) {
      try {
        await supabase.from('room_members').delete().eq('room_id', roomId).eq('player_id', state.playerId);
        await supabase.from('rooms').update({ current_players: room.currentPlayers }).eq('id', roomId);
      } catch (err) {
        console.error('[LOBBY] Leave room DB error:', err);
      }
    }

    // Notify remaining members
    broadcastToRoom(roomId, {
      type: 'player_left_room',
      roomId,
      playerId: state.playerId,
    });

    console.log(`[LOBBY] ${state.username} left room "${room.name}"`);
  }

  state.roomId = null;
  send(ws, { type: 'room_left' });
  broadcastRoomList();
}

// ─── Game Start ───

async function handleStartGame(ws) {
  const state = connectedPlayers.get(ws);
  if (!state.playerId || !state.roomId) {
    return send(ws, { type: 'error', message: 'Not in a room' });
  }

  const room = rooms.get(state.roomId);
  if (!room) return send(ws, { type: 'error', message: 'Room not found' });

  // Only host can start
  if (state.playerId !== room.hostId) {
    return send(ws, { type: 'error', message: 'Only the host can start the game' });
  }

  if (room.currentPlayers < 2) {
    return send(ws, { type: 'error', message: 'Need at least 2 players to start' });
  }

  // Update room status
  room.status = 'ingame';

  if (supabase) {
    try {
      await supabase.from('rooms').update({ status: 'ingame' }).eq('id', room.id);
    } catch (err) {
      console.error('[LOBBY] Start game DB error:', err);
    }
  }

  console.log(`[LOBBY] Game starting in room "${room.name}" (channel: ${room.relayChannelId})`);

  // Use the SAME host as the lobby but change the path to /relay
  // This ensures it works through Ngrok automatically!
  const relayUrl = 'MERGED_RELAY'; 

  // Notify all room members with relay connection details
  broadcastToRoom(room.id, {
    type: 'game_starting',
    relayHost: relayUrl, // Special flag for the client to use the lobby URL
    channelId: room.relayChannelId,
    players: room.members,
  });

  broadcastRoomList();
}

// ─── Relay Handler (Merged) ───

function handleRelayConnection(ws, req) {
  const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  relaySocketState.set(ws, { channelId: null, joined: false, ip: clientIp });

  ws.on('message', (data, isBinary) => {
    const state = relaySocketState.get(ws);

    if (!state.joined) {
      if (isBinary) return;
      const message = data.toString().trim();
      if (message.startsWith('JOIN:')) {
        const channelId = message.slice(5).trim();
        if (!relayChannels.has(channelId)) relayChannels.set(channelId, new Set());
        const channel = relayChannels.get(channelId);
        if (channel.size >= MAX_RELAY_CHANNEL_SIZE) { ws.send('ERROR:Full'); return; }
        channel.add(ws);
        state.channelId = channelId;
        state.joined = true;
        ws.send('OK');
        console.log(`[RELAY] Joined channel ${channelId}`);
        return;
      }
    } else if (isBinary) {
      const channel = relayChannels.get(state.channelId);
      if (!channel) return;
      for (const peer of channel) {
        if (peer !== ws && peer.readyState === 1) peer.send(data, { binary: true });
      }
    }
  });

  ws.on('close', () => {
    const state = relaySocketState.get(ws);
    if (state && state.channelId) {
      const channel = relayChannels.get(state.channelId);
      if (channel) {
        channel.delete(ws);
        if (channel.size === 0) relayChannels.delete(state.channelId);
      }
    }
  });
}

// ─── Chat Handler ───

async function handleChat(ws, msg) {
  const state = connectedPlayers.get(ws);
  if (!state.playerId) return send(ws, { type: 'error', message: 'Not logged in' });

  let { message } = msg;
  if (!message || typeof message !== 'string') return;

  message = message.trim().slice(0, MAX_MESSAGE_LENGTH);
  if (message.length === 0) return;

  const chatMsg = {
    from: state.username,
    message,
    timestamp: new Date().toISOString(),
  };

  // Store in memory
  chatHistory.push(chatMsg);
  if (chatHistory.length > MAX_CHAT_HISTORY) {
    chatHistory.shift();
  }

  // Persist to DB
  if (supabase) {
    try {
      await supabase.from('chat_messages').insert({
        player_id: state.playerId,
        username: state.username,
        message,
      });
    } catch (err) {
      console.error('[LOBBY] Chat DB error:', err);
    }
  }

  // Broadcast to all logged-in players
  broadcast({ type: 'chat_message', ...chatMsg });
}

// ─── Room Chat ───

async function handleRoomChat(ws, msg) {
  const state = connectedPlayers.get(ws);
  if (!state || !state.playerId || !state.roomId) return send(ws, { type: 'error', message: 'Not in a room' });
  let message = String(msg.message || '').trim().slice(0, MAX_MESSAGE_LENGTH);
  if (!message) return;

  broadcastToRoom(state.roomId, {
    type: 'room_chat_message',
    from: state.displayName || state.username,
    avatar: state.avatar,
    message,
    timestamp: new Date().toISOString(),
  });
}

// ─── Disconnect Handler ───

async function handleDisconnect(ws) {
  const state = connectedPlayers.get(ws);
  if (!state) return;
  console.log(`[LOBBY] Disconnected: ${state.username || 'unauthenticated'}`);
  if (state.roomId) await handleLeaveRoom(ws);
  if (state.playerId) {
    notifyFriendsOnline(state, false);
    if (supabase) {
      try { await supabase.from('players').update({ is_online: false, last_seen: new Date().toISOString() }).eq('id', state.playerId); } catch (e) {}
    }
    playerSockets.delete(state.playerId);
  }
  connectedPlayers.delete(ws);
  broadcastPlayerCount();
}

// ─── Profile Handlers ───

async function handleUpdateProfile(ws, msg) {
  const state = connectedPlayers.get(ws);
  if (!state || !state.playerId) return send(ws, { type: 'error', message: 'Not logged in' });
  const { displayName, realName, avatar } = msg;
  if (displayName !== undefined) state.displayName = String(displayName).slice(0, 30) || state.username;
  if (realName !== undefined) state.realName = String(realName).slice(0, 50);
  if (avatar !== undefined && AVATARS.includes(avatar)) state.avatar = avatar;
  if (supabase) {
    try { await supabase.from('players').update({ display_name: state.displayName, real_name: state.realName, avatar: state.avatar }).eq('id', state.playerId); } catch (e) {}
  } else {
    const mp = memoryPlayers.get(state.username);
    if (mp) { mp.displayName = state.displayName; mp.realName = state.realName; mp.avatar = state.avatar; }
  }
  send(ws, { type: 'profile_updated', displayName: state.displayName, realName: state.realName, avatar: state.avatar });
}

async function handleSearchUsers(ws, msg) {
  const state = connectedPlayers.get(ws);
  if (!state || !state.playerId) return;
  const query = String(msg.query || '').trim();
  if (query.length < 2) return send(ws, { type: 'search_results', users: [] });
  let results = [];
  if (supabase) {
    const { data } = await supabase.from('players').select('id, username, display_name, user_tag, avatar')
      .or(`user_tag.ilike.%${query}%,display_name.ilike.%${query}%`).neq('id', state.playerId).limit(20);
    results = (data || []).map(p => ({ id: p.id, username: p.username, displayName: p.display_name, userTag: p.user_tag, avatar: p.avatar }));
  } else {
    for (const [, mp] of memoryPlayers) {
      if (mp.id === state.playerId) continue;
      const q = query.toLowerCase();
      if (mp.userTag.toLowerCase().includes(q) || mp.displayName.toLowerCase().includes(q) || mp.username.toLowerCase().includes(q)) {
        results.push({ id: mp.id, username: mp.username, displayName: mp.displayName, userTag: mp.userTag, avatar: mp.avatar });
      }
    }
  }
  send(ws, { type: 'search_results', users: results.slice(0, 20) });
}

// ─── Friend Handlers ───

async function handleSendFriendRequest(ws, msg) {
  const state = connectedPlayers.get(ws);
  if (!state || !state.playerId) return send(ws, { type: 'error', message: 'Not logged in' });
  const { userTag, userId } = msg;
  let targetId = userId;
  if (!targetId && userTag) {
    if (supabase) {
      const { data } = await supabase.from('players').select('id').eq('user_tag', userTag).single();
      targetId = data?.id;
    } else {
      for (const [, mp] of memoryPlayers) { if (mp.userTag === userTag) { targetId = mp.id; break; } }
    }
  }
  if (!targetId) return send(ws, { type: 'error', message: 'User not found' });
  if (targetId === state.playerId) return send(ws, { type: 'error', message: 'Cannot add yourself' });
  const existing = memoryFriendships.find(f =>
    (f.requesterId === state.playerId && f.addresseeId === targetId) || (f.requesterId === targetId && f.addresseeId === state.playerId));
  if (existing) return send(ws, { type: 'error', message: existing.status === 'accepted' ? 'Already friends' : 'Request already pending' });
  const fid = uuidv4();
  if (supabase) {
    try { await supabase.from('friendships').insert({ id: fid, requester_id: state.playerId, addressee_id: targetId, status: 'pending' }); } catch (e) { return send(ws, { type: 'error', message: 'Failed to send request' }); }
  } else {
    memoryFriendships.push({ id: fid, requesterId: state.playerId, addresseeId: targetId, status: 'pending' });
  }
  send(ws, { type: 'friend_request_sent', friendshipId: fid });
  const targetWs = playerSockets.get(targetId);
  if (targetWs) send(targetWs, { type: 'friend_request', friendshipId: fid, from: { id: state.playerId, username: state.username, displayName: state.displayName, avatar: state.avatar, userTag: state.userTag } });
}

async function handleAcceptFriendRequest(ws, msg) {
  const state = connectedPlayers.get(ws);
  if (!state || !state.playerId) return;
  const { friendshipId } = msg;
  if (supabase) {
    await supabase.from('friendships').update({ status: 'accepted' }).eq('id', friendshipId).eq('addressee_id', state.playerId);
  } else {
    const f = memoryFriendships.find(f => f.id === friendshipId && f.addresseeId === state.playerId);
    if (f) f.status = 'accepted';
  }
  sendFriendList(ws, state);
  const f = memoryFriendships.find(f => f.id === friendshipId);
  if (f) {
    const otherWs = playerSockets.get(f.requesterId);
    if (otherWs) { const os = connectedPlayers.get(otherWs); if (os) sendFriendList(otherWs, os); }
  }
  send(ws, { type: 'friend_request_accepted', friendshipId });
}

async function handleDeclineFriendRequest(ws, msg) {
  const state = connectedPlayers.get(ws);
  if (!state || !state.playerId) return;
  const { friendshipId } = msg;
  if (supabase) {
    await supabase.from('friendships').delete().eq('id', friendshipId).eq('addressee_id', state.playerId);
  } else {
    const idx = memoryFriendships.findIndex(f => f.id === friendshipId && f.addresseeId === state.playerId);
    if (idx >= 0) memoryFriendships.splice(idx, 1);
  }
  send(ws, { type: 'friend_request_declined', friendshipId });
}

async function handleRemoveFriend(ws, msg) {
  const state = connectedPlayers.get(ws);
  if (!state || !state.playerId) return;
  const { friendId } = msg;
  if (supabase) {
    await supabase.from('friendships').delete().or(`and(requester_id.eq.${state.playerId},addressee_id.eq.${friendId}),and(requester_id.eq.${friendId},addressee_id.eq.${state.playerId})`);
  } else {
    const idx = memoryFriendships.findIndex(f => (f.requesterId === state.playerId && f.addresseeId === friendId) || (f.requesterId === friendId && f.addresseeId === state.playerId));
    if (idx >= 0) memoryFriendships.splice(idx, 1);
  }
  send(ws, { type: 'friend_removed', friendId });
  const otherWs = playerSockets.get(friendId);
  if (otherWs) send(otherWs, { type: 'friend_removed', friendId: state.playerId });
}

async function handleInviteToRoom(ws, msg) {
  const state = connectedPlayers.get(ws);
  if (!state || !state.playerId || !state.roomId) return send(ws, { type: 'error', message: 'Not in a room' });
  const { friendId } = msg;
  const room = rooms.get(state.roomId);
  if (!room) return;
  const targetWs = playerSockets.get(friendId);
  if (targetWs) {
    send(targetWs, { type: 'room_invite', from: { displayName: state.displayName, avatar: state.avatar }, room: getPublicRoom(room) });
  }
  send(ws, { type: 'invite_sent', friendId });
}

async function handleAcceptInvite(ws, msg) {
  const state = connectedPlayers.get(ws);
  if (!state || !state.playerId) return;
  await handleJoinRoom(ws, { roomId: msg.roomId });
}

// ─── Friend Helpers ───

function getFriendsFor(playerId) {
  const friends = [], pending = [];
  for (const f of memoryFriendships) {
    if (f.status === 'accepted') {
      if (f.requesterId === playerId) friends.push(f.addresseeId);
      else if (f.addresseeId === playerId) friends.push(f.requesterId);
    } else if (f.status === 'pending' && f.addresseeId === playerId) {
      pending.push(f);
    }
  }
  return { friends, pending };
}

function getPlayerInfo(playerId) {
  for (const [, s] of connectedPlayers) {
    if (s.playerId === playerId) return { id: s.playerId, username: s.username, displayName: s.displayName, avatar: s.avatar, userTag: s.userTag, isOnline: true };
  }
  for (const [, mp] of memoryPlayers) {
    if (mp.id === playerId) return { id: mp.id, username: mp.username, displayName: mp.displayName, avatar: mp.avatar, userTag: mp.userTag, isOnline: false };
  }
  return null;
}

function sendFriendList(ws, state) {
  if (!state.playerId) return;
  const { friends: fids, pending } = getFriendsFor(state.playerId);
  const friends = fids.map(fid => {
    const info = getPlayerInfo(fid);
    if (!info) return null;
    const fs = findPlayerState(fid);
    return { ...info, isOnline: !!fs, roomId: fs?.roomId || null };
  }).filter(Boolean);
  const pendingRequests = pending.map(f => {
    const info = getPlayerInfo(f.requesterId);
    return info ? { friendshipId: f.id, ...info } : null;
  }).filter(Boolean);
  send(ws, { type: 'friend_list', friends, pendingRequests });
}

function notifyFriendsOnline(state, isOnline) {
  if (!state.playerId) return;
  const { friends: fids } = getFriendsFor(state.playerId);
  for (const fid of fids) {
    const ws = playerSockets.get(fid);
    if (ws) send(ws, { type: isOnline ? 'friend_online' : 'friend_offline', friendId: state.playerId, displayName: state.displayName, avatar: state.avatar });
  }
}

// ─── Broadcast Helpers ───

function send(ws, msg) { if (ws.readyState === 1) ws.send(JSON.stringify(msg)); }

function broadcast(msg, excludeWs = null) {
  const data = JSON.stringify(msg);
  for (const [ws, state] of connectedPlayers) { if (ws !== excludeWs && state.playerId && ws.readyState === 1) ws.send(data); }
}

function broadcastToRoom(roomId, msg, excludeWs = null) {
  const room = rooms.get(roomId);
  if (!room) return;
  const data = JSON.stringify(msg);
  for (const member of room.members) { const ws = playerSockets.get(member.playerId); if (ws && ws !== excludeWs && ws.readyState === 1) ws.send(data); }
}

function broadcastRoomList() { broadcast({ type: 'room_list', rooms: getPublicRoomList() }); }
function broadcastPlayerCount() { broadcast({ type: 'player_count', count: Array.from(connectedPlayers.values()).filter(s => s.playerId).length }); }

// ─── Data Helpers ───

function getPublicRoomList() { return Array.from(rooms.values()).filter(r => r.status !== 'closed').map(r => getPublicRoom(r)); }

function getPublicRoom(room) {
  return {
    id: room.id, name: room.name, hostName: room.hostName,
    maxPlayers: room.maxPlayers, currentPlayers: room.currentPlayers,
    hasPassword: room.hasPassword, status: room.status,
    members: room.members.map(m => ({ username: m.username, avatar: m.avatar })),
    createdAt: room.createdAt,
  };
}

function findPlayerState(playerId) {
  for (const [, state] of connectedPlayers) { if (state.playerId === playerId) return state; }
  return null;
}

// ─── Start ───

server.listen(PORT, () => {
  console.log(`
╔══════════════════════════════════════════════╗
║         CrusaderNet Lobby Server             ║
║         Port: ${String(PORT).padEnd(30)}║
║         Supabase: ${supabase ? 'Connected' : 'Memory-only mode'}${supabase ? '            ' : '      '}║
║         Relay: ${RELAY_URL.padEnd(29)}║
║         Status: READY                        ║
╚══════════════════════════════════════════════╝
  `);
});

