/**
 * CrusaderNet — Lobby Client
 * Handles WebSocket communication, UI updates, friends, profiles.
 */
(() => {
  let ws = null;
  let player = { id: null, username: null, natType: 'unknown', displayName: null, userTag: null, avatar: 'knight', realName: '' };
  let currentRoom = null;
  let gamePath = null;
  let friends = [];
  let pendingRequests = [];
  let config = { lobbyUrl: 'ws://localhost:3000', relayUrl: 'ws://localhost:4000' };
  let pingInterval = null, reconnectTimer = null, reconnectAttempts = 0;
  let savedCreds = null; // for auto-re-login
  const MAX_RECONNECT = 5;
  const AVATAR_MAP = {
    knight:'⚔️', king:'👑', archer:'🏹', wizard:'🧙', shield:'🛡️',
    dragon:'🐉', castle:'🏰', sword:'🗡️', crown:'👸', helmet:'⛑️'
  };

  const $ = s => document.querySelector(s);
  const $$ = s => document.querySelectorAll(s);
  const els = {
    screenAuth: $('#screen-auth'), screenLobby: $('#screen-lobby'),
    formLogin: $('#form-login'), formRegister: $('#form-register'),
    authMessage: $('#auth-message'), connectionStatus: $('#connection-status'),
    playerName: $('#player-name'), playerTag: $('#player-tag'),
    playerAvatar: $('#player-avatar'), playerNat: $('#player-nat'),
    onlineCount: $('#online-count'), roomCount: $('#room-count'),
    roomList: $('#room-list'), roomListEmpty: $('#room-list-empty'),
    roomListCount: $('#room-list-count'),
    chatMessages: $('#chat-messages'), chatInput: $('#chat-input'), formChat: $('#form-chat'),
    roomDetail: $('#room-detail'), roomDetailName: $('#room-detail-name'),
    roomMembers: $('#room-members'), btnStartGame: $('#btn-start-game'),
    btnLeaveRoom: $('#btn-leave-room'), btnCreateRoom: $('#btn-create-room'),
    modalCreateRoom: $('#modal-create-room'), formCreateRoom: $('#form-create-room'),
    gameStatus: $('#game-status'), gamePath: $('#game-path'), gamePathText: $('#game-path-text'),
    btnFindGame: $('#btn-find-game'), btnBrowseGame: $('#btn-browse-game'),
    toastContainer: $('#toast-container'),
    friendList: $('#friend-list'), friendRequests: $('#friend-requests'),
    btnAddFriend: $('#btn-add-friend'),
    modalAddFriend: $('#modal-add-friend'), friendSearchInput: $('#friend-search-input'),
    searchResults: $('#search-results'),
    modalEditProfile: $('#modal-edit-profile'), btnEditProfile: $('#btn-edit-profile'),
    avatarGrid: $('#avatar-grid'),
    profileDisplayName: $('#profile-display-name'), profileRealName: $('#profile-real-name'),
    panelFriends: $('#panel-friends'), panelChat: $('#panel-chat'),
    authParticles: $('#auth-particles'),
    roomChatMessages: $('#room-chat-messages'), roomChatInput: $('#room-chat-input'), formRoomChat: $('#form-room-chat'),
    serverToggle: $('#server-toggle'), serverInputWrap: $('#server-input-wrap'), serverAddress: $('#server-address'),
    modalLaunch: $('#modal-game-starting'), launchInstruction: $('#launch-instruction'),
    launchStepFinal: $('#launch-step-final'), btnCloseLaunch: $('#btn-close-launch-modal'),
  };

  async function init() {
    if (window.crusaderNet) config = await window.crusaderNet.config.get();
    loadServerAddress();
    setupWindowControls(); setupAuthUI(); setupLobbyUI(); setupProfileUI(); setupFriendUI();
    setupPanelTabs(); createParticles();
    connectToServer(); findGame();
  }

  // ─── Server Address ───
  function loadServerAddress() {
    const saved = localStorage.getItem('crusadernet_server');
    if (saved) {
      els.serverAddress.value = saved;
      applyServerAddress(saved);
    }
  }

  function applyServerAddress(addr) {
    if (!addr || !addr.trim()) return;
    addr = addr.trim().replace(/^(wss?|https?):\/\//, '').replace(/\/+$/, '');
    if (addr.includes('.') || addr.includes(':')) {
      const proto = addr.includes('localhost') || addr.includes('127.0.0.1') ? 'ws' : 'wss';
      config.lobbyUrl = `${proto}://${addr}`;
    }
    localStorage.setItem('crusadernet_server', addr);
  }

  function setupPanelTabs() {
    $$('.panel-tab').forEach(tab => tab.addEventListener('click', () => {
      $$('.panel-tab').forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      const p = tab.dataset.panel;
      els.panelFriends.classList.toggle('hidden', p !== 'friends');
      els.panelChat.classList.toggle('hidden', p !== 'chat');
    }));
  }

  function createParticles() {
    if (!els.authParticles) return;
    const c = document.createElement('canvas');
    c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
    els.authParticles.appendChild(c);
    const ctx = c.getContext('2d');
    let w, h, dots = [];
    function resize() { w = c.width = c.offsetWidth; h = c.height = c.offsetHeight; }
    window.addEventListener('resize', resize); resize();
    for (let i=0; i<40; i++) dots.push({ x:Math.random()*w, y:Math.random()*h, vx:Math.random()*0.5-0.25, vy:Math.random()*0.5-0.25, r:Math.random()*2 });
    function draw() {
      ctx.clearRect(0,0,w,h); ctx.fillStyle = 'rgba(212,175,55,0.1)';
      dots.forEach(d => {
        d.x += d.vx; d.y += d.vy;
        if (d.x < 0) d.x = w; if (d.x > w) d.x = 0; if (d.y < 0) d.y = h; if (d.y > h) d.y = 0;
        ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, Math.PI*2); ctx.fill();
      });
      requestAnimationFrame(draw);
    }
    draw();
  }

  // ─── Connection ───
  function connectToServer() {
    if (ws) { ws.onclose = null; ws.close(); }
    console.log('[LOBBY] Connecting to:', config.lobbyUrl);
    updateConnectionStatus('connecting');
    
    ws = new WebSocket(config.lobbyUrl);
    ws.onopen = () => {
      console.log('[LOBBY] Connected!'); updateConnectionStatus('connected');
      reconnectAttempts = 0;
      if (savedCreds) login(savedCreds.username, savedCreds.password);
    };
    ws.onmessage = e => handleMessage(JSON.parse(e.data));
    ws.onclose = () => {
      console.log('[LOBBY] Disconnected'); updateConnectionStatus('disconnected');
      if (reconnectAttempts < MAX_RECONNECT) {
        reconnectAttempts++;
        reconnectTimer = setTimeout(connectToServer, 3000);
      }
    };
    ws.onerror = err => console.error('[LOBBY] WebSocket error:', err);
  }

  function updateConnectionStatus(status) {
    const dot = els.connectionStatus.querySelector('.status-dot');
    const text = els.connectionStatus.querySelector('span');
    dot.className = 'status-dot ' + status;
    text.textContent = status.charAt(0).toUpperCase() + status.slice(1);
  }

  function send(type, data = {}) { if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type, ...data })); }

  // ─── Protocol Handlers ───
  function handleMessage(msg) {
    switch (msg.type) {
      case 'login_ok':
        player = { ...player, ...msg };
        savedCreds = { username: msg.username, password: els.formLogin.password.value };
        showScreen('lobby'); updatePlayerUI(); break;
      case 'login_fail':
      case 'register_fail':
        showAuthMessage(msg.reason, 'error'); break;
      case 'register_ok':
        showAuthMessage(msg.message, 'success'); break;
      case 'room_list':
        renderRoomList(msg.rooms); break;
      case 'room_joined':
        currentRoom = msg.room; renderRoomDetail(); break;
      case 'room_left':
        currentRoom = null; hideRoomDetail(); break;
      case 'player_joined_room':
      case 'player_left_room':
        if (currentRoom && msg.roomId === currentRoom.id) {
          // Refresh room members (simplified)
          send('join_room', { roomId: currentRoom.id, silent: true });
        }
        break;
      case 'room_chat':
        appendRoomChatMessage(msg.from, msg.message, msg.timestamp); break;
      case 'chat':
        appendChatMessage(msg.from, msg.message, msg.timestamp); break;
      case 'chat_history':
        msg.messages.forEach(m => appendChatMessage(m.from, m.message, m.timestamp, false));
        scrollChat(); break;
      case 'friend_list':
        friends = msg.friends; pendingRequests = msg.pendingRequests;
        renderFriendList(); break;
      case 'game_starting':
        handleGameStarting(msg); break;
      case 'error':
        showToast(msg.message, 'error'); break;
    }
  }

  // ─── Auth UI ───
  function setupAuthUI() {
    els.formLogin.addEventListener('submit', e => {
      e.preventDefault();
      login(els.formLogin.username.value, els.formLogin.password.value);
    });
    els.formRegister.addEventListener('submit', e => {
      e.preventDefault();
      send('register', { username: els.formRegister.username.value, password: els.formRegister.password.value });
    });
    $$('.auth-tab').forEach(tab => tab.addEventListener('click', () => {
      $$('.auth-tab').forEach(t => t.classList.remove('active'));
      $$('.auth-form').forEach(f => f.classList.remove('active'));
      tab.classList.add('active');
      $(`#form-${tab.dataset.tab}`).classList.add('active');
    }));
    els.serverToggle.addEventListener('click', () => {
      els.serverInputWrap.hidden = !els.serverInputWrap.hidden;
    });
    els.serverAddress.addEventListener('change', () => {
      applyServerAddress(els.serverAddress.value);
      connectToServer();
    });
  }

  function login(username, password) {
    send('login', { username, password });
  }

  function showScreen(id) {
    els.screenAuth.classList.toggle('active', id === 'auth');
    els.screenLobby.classList.toggle('active', id === 'lobby');
  }

  function showAuthMessage(text, type) {
    els.authMessage.textContent = text;
    els.authMessage.className = `auth-message ${type}`;
    els.authMessage.hidden = false;
  }

  // ─── Lobby UI ───
  function setupLobbyUI() {
    updatePlayerUI();
    els.btnCreateRoom.addEventListener('click', () => els.modalCreateRoom.hidden = false);
    $('#modal-close-create').addEventListener('click', () => els.modalCreateRoom.hidden = true);
    els.formCreateRoom.addEventListener('submit', e => {
      e.preventDefault();
      send('create_room', {
        name: $('#room-name').value,
        maxPlayers: parseInt($('#room-max-players').value),
        password: $('#room-password').value
      });
      els.modalCreateRoom.hidden = true;
    });
    els.btnLeaveRoom.addEventListener('click', () => send('leave_room'));
    els.btnStartGame.addEventListener('click', () => send('start_game'));
    els.formChat.addEventListener('submit', e => {
      e.preventDefault();
      if (els.chatInput.value.trim()) { send('chat', { message: els.chatInput.value }); els.chatInput.value = ''; }
    });
    els.formRoomChat.addEventListener('submit', e => {
      e.preventDefault();
      if (els.roomChatInput.value.trim()) { send('room_chat', { message: els.roomChatInput.value }); els.roomChatInput.value = ''; }
    });
    els.btnFindGame.addEventListener('click', findGame);
    els.btnBrowseGame.addEventListener('click', browseGame);
    $('#btn-logout').addEventListener('click', () => { player = { id: null, username: null }; currentRoom = null; savedCreds = null; showScreen('auth'); ws?.close(); connectToServer(); });
    els.btnCloseLaunch.addEventListener('click', () => els.modalLaunch.hidden = true);
  }

  function updatePlayerUI() {
    els.playerName.textContent = player.displayName || player.username || '⚔️ Knight';
    els.playerTag.textContent = player.userTag || '#0000';
    els.playerAvatar.textContent = AVATAR_MAP[player.avatar] || '⚔️';
    els.playerNat.textContent = player.natType.toUpperCase();
    els.playerNat.className = 'nat-badge ' + player.natType;
  }

  function renderRoomList(rooms) {
    els.roomListCount.textContent = `${rooms.length} rooms`;
    els.roomListEmpty.hidden = rooms.length > 0;
    els.roomList.innerHTML = rooms.map(room => `
      <div class="room-card ${room.status}" onclick="joinRoom('${room.id}')">
        <div class="room-card-info">
          <div class="room-card-name">${esc(room.name)}${room.hasPassword ? ' <span class="lock-icon">🔒</span>' : ''}</div>
          <div class="room-card-meta">Host: ${esc(room.hostName)}</div>
        </div>
        <div class="room-card-players ${room.currentPlayers >= room.maxPlayers ? 'full' : ''}">${room.currentPlayers}/${room.maxPlayers}</div>
        <span class="room-card-status ${room.status}">${room.status === 'open' ? 'Open' : 'In Game'}</span>
      </div>`).join('');
  }

  function renderRoomDetail() {
    if (!currentRoom) return;
    els.roomDetail.hidden = false;
    els.roomDetailName.textContent = currentRoom.name;
    els.roomMembers.innerHTML = currentRoom.members.map(m => `<div class="room-member"><span>${AVATAR_MAP[m.avatar]||'⚔️'} ${esc(m.username)}</span>${m.username === currentRoom.hostName ? '<span class="host-badge">HOST</span>' : ''}</div>`).join('');
    const isHost = currentRoom.hostName === (player.displayName || player.username);
    els.btnStartGame.hidden = !isHost;
    els.btnStartGame.disabled = currentRoom.currentPlayers < 2;
    renderFriendList(); // refresh invite buttons
  }
  function hideRoomDetail() { els.roomDetail.hidden = true; }

  // ─── Game Starting ───
  async function handleGameStarting(msg) {
    const isHost = currentRoom?.hostId === player.id;
    els.modalLaunch.hidden = false;
    els.launchInstruction.textContent = 'Connecting to Battle Channel...';
    els.launchStepFinal.textContent = isHost ? "Host clicks 'Host' and waits." : "Joiner clicks 'Join' (connect to 127.0.0.1).";

    if (window.crusaderNet) {
      // Determine relay host (if merged, use current lobby server URL)
      let relayHost = msg.relayHost;
      if (relayHost === 'MERGED_RELAY') {
        const saved = localStorage.getItem('crusadernet_server');
        if (saved) {
          const proto = saved.includes('localhost') || saved.includes('127.0.0.1') ? 'ws' : 'wss';
          relayHost = `${proto}://${saved}/relay`;
        } else {
          relayHost = window.location.origin.replace(/^http/, 'ws') + '/relay';
        }
      }

      // Start tunnel
      const r = await window.crusaderNet.tunnel.start(relayHost, msg.channelId);
      if (r.success) {
        els.launchInstruction.textContent = 'Tunnel Ready! Launching Game...';
        
        // If no game path, prompt now
        let path = gamePath;
        if (!path) {
          showToast('Game path not set! Please locate the game.', 'warning');
          const browse = await window.crusaderNet.game.browse();
          if (browse.found) {
            path = browse.path;
            gamePath = path;
            els.gamePathText.textContent = path;
            els.gameStatus.className = 'game-status found';
            els.gameStatus.innerHTML = '<span>✅ Found!</span>';
          }
        }

        if (path) {
          if (!isHost) {
            try {
              await navigator.clipboard.writeText('127.0.0.1');
              showToast('IP 127.0.0.1 copied! Paste it in the game join screen.', 'success');
            } catch (e) {}
          }
          await window.crusaderNet.game.launch(path, { isHost });
          els.launchInstruction.textContent = isHost ? 'Hosting Battle... Wait for players!' : 'Joining Battle... Enter 127.0.0.1 if asked!';
        } else {
          els.launchInstruction.textContent = 'Error: Game not found.';
          showToast('Could not launch game: path missing.', 'error');
        }
      } else {
        els.launchInstruction.textContent = 'Error: Tunnel Connection Failed.';
        showToast(`Tunnel failed: ${r.error}`, 'error');
      }
    } else {
      els.launchInstruction.textContent = 'Browser Mode: Tunnel Mocked.';
    }
  }

  // ─── Chat ───
  function appendChatMessage(from, message, timestamp, scroll = true) {
    const time = timestamp ? new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    const div = document.createElement('div'); div.className = 'chat-msg';
    div.innerHTML = `<span class="chat-msg-author">${esc(from)}</span><span class="chat-msg-text">${esc(message)}</span><span class="chat-msg-time">${time}</span>`;
    els.chatMessages.appendChild(div); if (scroll) scrollChat();
  }
  function scrollChat() { els.chatMessages.scrollTop = els.chatMessages.scrollHeight; }

  function appendRoomChatMessage(from, message, timestamp) {
    const time = timestamp ? new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    const div = document.createElement('div'); div.className = 'room-chat-msg';
    div.innerHTML = `<span class="chat-msg-author">${esc(from)}</span><span class="chat-msg-text">${esc(message)}</span><span class="chat-msg-time">${time}</span>`;
    els.roomChatMessages.appendChild(div);
  }

  // ─── Profile ───
  function setupProfileUI() {
    els.btnEditProfile.addEventListener('click', () => {
      els.profileDisplayName.value = player.displayName || '';
      els.profileRealName.value = player.realName || '';
      renderAvatarGrid();
      els.modalEditProfile.hidden = false;
    });
    $('#modal-close-profile').addEventListener('click', () => els.modalEditProfile.hidden = true);
    $('#form-edit-profile').addEventListener('submit', e => {
      e.preventDefault();
      const selected = $('.avatar-option.selected')?.dataset.avatar || player.avatar;
      send('update_profile', {
        displayName: els.profileDisplayName.value,
        realName: els.profileRealName.value,
        avatar: selected
      });
      player = { ...player, displayName: els.profileDisplayName.value, realName: els.profileRealName.value, avatar: selected };
      updatePlayerUI();
      els.modalEditProfile.hidden = true;
    });
  }

  function renderAvatarGrid() {
    els.avatarGrid.innerHTML = Object.keys(AVATAR_MAP).map(a => `
      <div class="avatar-option ${a === player.avatar ? 'selected' : ''}" data-avatar="${a}">${AVATAR_MAP[a]}</div>
    `).join('');
    $$('.avatar-option').forEach(opt => opt.addEventListener('click', () => {
      $$('.avatar-option').forEach(o => o.classList.remove('selected'));
      opt.classList.add('selected');
    }));
  }

  // ─── Game Management ───
  async function findGame() {
    if (!window.crusaderNet) return;
    els.gameStatus.innerHTML = '<span>🔍 Searching...</span>';
    const r = await window.crusaderNet.game.find();
    if (r.found) {
      gamePath = r.path; els.gamePathText.textContent = r.path;
      els.gameStatus.className = 'game-status found';
      els.gameStatus.innerHTML = '<span>✅ Found!</span>';
    } else {
      els.gameStatus.className = 'game-status not-found';
      els.gameStatus.innerHTML = '<span>❌ Not found — use Browse</span>';
    }
  }
  async function browseGame() {
    if (!window.crusaderNet) return;
    const r = await window.crusaderNet.game.browse();
    if (r.found) {
      gamePath = r.path; els.gamePathText.textContent = r.path;
      els.gameStatus.className = 'game-status found';
      els.gameStatus.innerHTML = '<span>✅ Found!</span>';
    }
  }

  // ─── Friends ───
  function setupFriendUI() {
    els.btnAddFriend.addEventListener('click', () => els.modalAddFriend.hidden = false);
    $('#modal-close-friend').addEventListener('click', () => els.modalAddFriend.hidden = true);
    els.friendSearchInput.addEventListener('input', debounce(() => {
      if (els.friendSearchInput.value.trim().length > 2) {
        send('search_users', { query: els.friendSearchInput.value });
      }
    }, 500));
  }

  window.joinRoom = id => send('join_room', { roomId: id });
  window.inviteToRoom = pid => send('invite_to_room', { playerId: pid });
  window.acceptFriend = fid => send('accept_friend_request', { friendshipId: fid });
  window.declineFriend = fid => send('decline_friend_request', { friendshipId: fid });

  function renderFriendList() {
    els.friendRequests.hidden = pendingRequests.length === 0;
    els.friendRequests.innerHTML = pendingRequests.map(r => `
      <div class="friend-request-item">
        <div class="fr-info"><span class="fr-name">${esc(r.displayName)}</span><span class="fr-tag">${esc(r.userTag)}</span></div>
        <div class="fr-actions">
          <button class="btn-accept" onclick="acceptFriend('${r.friendshipId}')">Accept</button>
          <button class="btn-decline" onclick="declineFriend('${r.friendshipId}')">✕</button>
        </div>
      </div>`).join('');

    els.friendList.innerHTML = friends.length === 0 ? '<div class="panel-empty"><span>👥</span><p>No friends yet. Add someone!</p></div>' : friends.map(f => `
      <div class="friend-item">
        <div class="friend-item-avatar">${AVATAR_MAP[f.avatar]||'⚔️'}<div class="friend-item-dot ${f.isOnline?'online':'offline'}"></div></div>
        <div class="friend-item-info">
          <span class="friend-item-name">${esc(f.displayName)}</span>
          <span class="friend-item-tag">${esc(f.userTag)}</span>
        </div>
        ${f.isOnline && currentRoom && currentRoom.hostName === (player.displayName || player.username) ? `<button class="btn btn-gold btn-sm" onclick="inviteToRoom('${f.id}')">Invite</button>` : ''}
      </div>`).join('');
  }

  // ─── Helpers ───
  function showToast(text, type) {
    const t = document.createElement('div'); t.className = `toast ${type}`; t.textContent = text;
    els.toastContainer.appendChild(t); setTimeout(() => t.remove(), 4000);
  }
  function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
  function esc(t) { const d = document.createElement('div'); d.textContent = t; return d.innerHTML; }

  init();
})();
