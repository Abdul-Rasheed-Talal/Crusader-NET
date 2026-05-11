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
      // Relay URL is sent by the server in game_starting, no need to set here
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
    resize(); window.addEventListener('resize', resize);
    for (let i = 0; i < 50; i++) dots.push({ x: Math.random()*w, y: Math.random()*h, r: Math.random()*2+.5, dx: (Math.random()-.5)*.3, dy: (Math.random()-.5)*.3, o: Math.random()*.5+.1 });
    (function draw() {
      ctx.clearRect(0,0,w,h);
      dots.forEach(d => {
        d.x += d.dx; d.y += d.dy;
        if (d.x < 0) d.x = w; if (d.x > w) d.x = 0;
        if (d.y < 0) d.y = h; if (d.y > h) d.y = 0;
        ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, Math.PI*2);
        ctx.fillStyle = `rgba(212,175,55,${d.o})`; ctx.fill();
      });
      requestAnimationFrame(draw);
    })();
  }

  function setupWindowControls() {
    if (!window.crusaderNet) return;
    $('#btn-minimize')?.addEventListener('click', () => window.crusaderNet.window.minimize());
    $('#btn-maximize')?.addEventListener('click', () => window.crusaderNet.window.maximize());
    $('#btn-close')?.addEventListener('click', () => window.crusaderNet.window.close());
  }

  // ─── WebSocket ───
  function connectToServer() {
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    updateConnectionStatus('connecting');
    try { ws = new WebSocket(config.lobbyUrl); } catch (e) { updateConnectionStatus('error'); scheduleReconnect(); return; }
    ws.onopen = () => {
      updateConnectionStatus('connected'); reconnectAttempts = 0; startPing();
      if (savedCreds) { sendMsg({ type: 'login', ...savedCreds }); }
    };
    ws.onmessage = (e) => { try { handleServerMessage(JSON.parse(e.data)); } catch (err) { console.error('[LOBBY] Parse error:', err); } };
    ws.onclose = () => { updateConnectionStatus('error'); stopPing(); if (player.id) scheduleReconnect(); };
    ws.onerror = () => updateConnectionStatus('error');
  }
  function scheduleReconnect() {
    if (reconnectAttempts >= MAX_RECONNECT) { showToast('Connection lost. Restart the app.', 'error'); return; }
    reconnectTimer = setTimeout(connectToServer, Math.min(1000 * Math.pow(2, reconnectAttempts++), 10000));
  }
  function sendMsg(msg) { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg)); }
  function startPing() { stopPing(); pingInterval = setInterval(() => sendMsg({ type: 'ping' }), 5000); }
  function stopPing() { if (pingInterval) { clearInterval(pingInterval); pingInterval = null; } }

  // ─── Server Message Handler ───
  function handleServerMessage(msg) {
    switch (msg.type) {
      case 'login_ok':
        player = { id: msg.id, username: msg.username, natType: msg.natType, displayName: msg.displayName, userTag: msg.userTag, avatar: msg.avatar, realName: msg.realName || '' };
        showScreen('lobby'); updatePlayerInfo(); detectNat(); break;
      case 'login_fail': showAuthMessage(msg.reason, 'error'); enableAuthButtons(); break;
      case 'register_ok': showAuthMessage(msg.message, 'success'); switchAuthTab('login'); enableAuthButtons(); break;
      case 'register_fail': showAuthMessage(msg.reason, 'error'); enableAuthButtons(); break;
      case 'room_list': renderRoomList(msg.rooms); break;
      case 'room_joined': currentRoom = msg.room; renderRoomDetail(); clearRoomChat(); break;
      case 'room_left': currentRoom = null; hideRoomDetail(); clearRoomChat(); break;
      case 'room_closed': currentRoom = null; hideRoomDetail(); clearRoomChat(); showToast(msg.reason || 'Room was closed', 'info'); break;
      case 'player_joined_room':
        if (currentRoom?.id === msg.roomId) { currentRoom.members.push(msg.player); currentRoom.currentPlayers = currentRoom.members.length; renderRoomDetail(); } break;
      case 'player_left_room':
        if (currentRoom?.id === msg.roomId) { currentRoom.members = currentRoom.members.filter(m => m.playerId !== msg.playerId); currentRoom.currentPlayers = currentRoom.members.length; renderRoomDetail(); } break;
      case 'game_starting': handleGameStarting(msg); break;
      case 'chat_message': appendChatMessage(msg.from, msg.message, msg.timestamp); break;
      case 'chat_history': els.chatMessages.innerHTML = ''; (msg.messages||[]).forEach(m => appendChatMessage(m.from, m.message, m.timestamp, false)); scrollChat(); break;
      case 'room_chat_message': appendRoomChatMessage(msg.from, msg.message, msg.timestamp); break;
      case 'player_count': els.onlineCount.textContent = msg.count; break;
      case 'profile_updated': player.displayName = msg.displayName; player.realName = msg.realName; player.avatar = msg.avatar; updatePlayerInfo(); showToast('Profile updated!', 'success'); break;
      case 'friend_list': friends = msg.friends || []; pendingRequests = msg.pendingRequests || []; renderFriendList(); break;
      case 'friend_request': pendingRequests.push(msg.from ? { friendshipId: msg.friendshipId, ...msg.from } : msg); renderFriendList(); showToast(`Friend request from ${msg.from?.displayName || 'someone'}`, 'info'); break;
      case 'friend_request_sent': showToast('Friend request sent!', 'success'); break;
      case 'friend_request_accepted': showToast('Friend request accepted!', 'success'); break;
      case 'friend_request_declined': break;
      case 'friend_removed': friends = friends.filter(f => f.id !== msg.friendId); renderFriendList(); break;
      case 'friend_online': { const f = friends.find(f => f.id === msg.friendId); if (f) { f.isOnline = true; renderFriendList(); } break; }
      case 'friend_offline': { const f = friends.find(f => f.id === msg.friendId); if (f) { f.isOnline = false; renderFriendList(); } break; }
      case 'room_invite': showToast(`${msg.from?.displayName} invited you to "${msg.room?.name}"`, 'info'); handleRoomInvite(msg); break;
      case 'invite_sent': showToast('Invite sent!', 'success'); break;
      case 'search_results': renderSearchResults(msg.users); break;
      case 'pong': break;
      case 'error': showToast(msg.message, 'error'); break;
    }
  }

  // ─── Auth UI ───
  function setupAuthUI() {
    $$('.auth-tab').forEach(t => t.addEventListener('click', () => switchAuthTab(t.dataset.tab)));
    // Server address toggle
    els.serverToggle.addEventListener('click', () => {
      const hidden = els.serverInputWrap.hidden;
      els.serverInputWrap.hidden = !hidden;
      els.serverToggle.textContent = hidden ? '🌐 Server Address ▴' : '🌐 Server Address ▾';
    });
    // When server address changes, reconnect
    els.serverAddress.addEventListener('change', () => {
      const addr = els.serverAddress.value.trim();
      applyServerAddress(addr);
      if (ws) { ws.close(); ws = null; }
      connectToServer();
    });
    els.formLogin.addEventListener('submit', e => {
      e.preventDefault(); disableAuthButtons(); hideAuthMessage();
      applyServerAddress(els.serverAddress.value);
      if (ws?.readyState !== WebSocket.OPEN) { ws?.close(); ws = null; connectToServer(); setTimeout(() => { const creds = { username: $('#login-username').value.trim(), password: $('#login-password').value }; savedCreds = creds; sendMsg({ type: 'login', ...creds }); }, 1000); return; }
      const creds = { username: $('#login-username').value.trim(), password: $('#login-password').value };
      savedCreds = creds;
      sendMsg({ type: 'login', ...creds });
    });
    els.formRegister.addEventListener('submit', e => {
      e.preventDefault();
      if ($('#reg-password').value !== $('#reg-confirm').value) { showAuthMessage('Passwords do not match', 'error'); return; }
      disableAuthButtons(); hideAuthMessage();
      applyServerAddress(els.serverAddress.value);
      sendMsg({ type: 'register', username: $('#reg-username').value.trim(), password: $('#reg-password').value });
    });
  }
  function switchAuthTab(tab) { $$('.auth-tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tab)); $$('.auth-form').forEach(f => f.classList.remove('active')); $(`#form-${tab}`).classList.add('active'); hideAuthMessage(); }
  function showAuthMessage(text, type) { els.authMessage.textContent = text; els.authMessage.className = `auth-message ${type}`; els.authMessage.hidden = false; }
  function hideAuthMessage() { els.authMessage.hidden = true; }
  function disableAuthButtons() { $$('.auth-form .btn').forEach(b => b.disabled = true); }
  function enableAuthButtons() { $$('.auth-form .btn').forEach(b => b.disabled = false); }

  // ─── Lobby UI ───
  function setupLobbyUI() {
    els.btnCreateRoom.addEventListener('click', () => els.modalCreateRoom.hidden = false);
    $('#modal-close-create').addEventListener('click', () => els.modalCreateRoom.hidden = true);
    els.modalCreateRoom.addEventListener('click', e => { if (e.target === els.modalCreateRoom) els.modalCreateRoom.hidden = true; });
    els.formCreateRoom.addEventListener('submit', e => {
      e.preventDefault();
      sendMsg({ type: 'create_room', name: $('#room-name').value.trim(), maxPlayers: parseInt($('#room-max-players').value), password: $('#room-password').value || undefined });
      els.modalCreateRoom.hidden = true; els.formCreateRoom.reset();
    });
    els.btnLeaveRoom.addEventListener('click', () => sendMsg({ type: 'leave_room' }));
    els.btnStartGame.addEventListener('click', () => sendMsg({ type: 'start_game' }));
    els.formChat.addEventListener('submit', e => { e.preventDefault(); const t = els.chatInput.value.trim(); if (!t) return; sendMsg({ type: 'chat', message: t }); els.chatInput.value = ''; });
    els.formRoomChat.addEventListener('submit', e => { e.preventDefault(); const t = els.roomChatInput.value.trim(); if (!t) return; sendMsg({ type: 'room_chat', message: t }); els.roomChatInput.value = ''; });
    els.btnFindGame.addEventListener('click', findGame);
    els.btnBrowseGame.addEventListener('click', browseGame);
    $('#btn-logout').addEventListener('click', () => { player = { id: null, username: null }; currentRoom = null; savedCreds = null; showScreen('auth'); ws?.close(); connectToServer(); });
    els.btnCloseLaunch.addEventListener('click', () => els.modalLaunch.hidden = true);
  }

  // ─── Profile UI ───
  function setupProfileUI() {
    els.btnEditProfile.addEventListener('click', openProfileModal);
    $('#modal-close-profile').addEventListener('click', () => els.modalEditProfile.hidden = true);
    els.modalEditProfile.addEventListener('click', e => { if (e.target === els.modalEditProfile) els.modalEditProfile.hidden = true; });
    $('#btn-save-profile').addEventListener('click', () => {
      sendMsg({ type: 'update_profile', displayName: els.profileDisplayName.value.trim(), realName: els.profileRealName.value.trim(), avatar: els.avatarGrid.querySelector('.selected')?.dataset?.avatar || player.avatar });
      els.modalEditProfile.hidden = true;
    });
    // Build avatar grid
    const avatars = ['knight','king','archer','wizard','shield','dragon','castle','sword','crown','helmet'];
    els.avatarGrid.innerHTML = avatars.map(a => `<button type="button" class="avatar-option" data-avatar="${a}">${AVATAR_MAP[a]}</button>`).join('');
    els.avatarGrid.addEventListener('click', e => { const opt = e.target.closest('.avatar-option'); if (!opt) return; els.avatarGrid.querySelectorAll('.avatar-option').forEach(o => o.classList.remove('selected')); opt.classList.add('selected'); });
  }
  function openProfileModal() {
    els.profileDisplayName.value = player.displayName || '';
    els.profileRealName.value = player.realName || '';
    els.avatarGrid.querySelectorAll('.avatar-option').forEach(o => o.classList.toggle('selected', o.dataset.avatar === player.avatar));
    els.modalEditProfile.hidden = false;
  }

  // ─── Friend UI ───
  function setupFriendUI() {
    els.btnAddFriend.addEventListener('click', () => { els.modalAddFriend.hidden = false; els.friendSearchInput.value = ''; els.searchResults.innerHTML = '<div class="search-results-empty">Type a name or tag to search</div>'; els.friendSearchInput.focus(); });
    $('#modal-close-friend').addEventListener('click', () => els.modalAddFriend.hidden = true);
    els.modalAddFriend.addEventListener('click', e => { if (e.target === els.modalAddFriend) els.modalAddFriend.hidden = true; });
    let searchTimer;
    els.friendSearchInput.addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { const q = els.friendSearchInput.value.trim(); if (q.length >= 2) sendMsg({ type: 'search_users', query: q }); else els.searchResults.innerHTML = '<div class="search-results-empty">Type at least 2 characters</div>'; }, 300); });
  }

  function renderFriendList() {
    // Pending requests
    if (pendingRequests.length > 0) {
      els.friendRequests.hidden = false;
      els.friendRequests.innerHTML = '<div style="font-size:11px;color:var(--gold);margin-bottom:4px;text-transform:uppercase">Pending Requests</div>' +
        pendingRequests.map(r => `<div class="friend-request-item"><span style="font-size:18px">${AVATAR_MAP[r.avatar]||'⚔️'}</span><div class="fr-info"><span class="fr-name">${esc(r.displayName||r.username)}</span><span class="fr-tag">${esc(r.userTag||'')}</span></div><div class="fr-actions"><button class="btn btn-small btn-accept" onclick="window.__acceptFR('${r.friendshipId}')">✓</button><button class="btn btn-small btn-decline" onclick="window.__declineFR('${r.friendshipId}')">✕</button></div></div>`).join('');
    } else { els.friendRequests.hidden = true; }

    // Friend list
    if (friends.length === 0) { els.friendList.innerHTML = '<div class="friend-list-empty">No friends yet. Add someone!</div>'; return; }
    const sorted = [...friends].sort((a, b) => (b.isOnline ? 1 : 0) - (a.isOnline ? 1 : 0));
    els.friendList.innerHTML = sorted.map(f => {
      const inviteBtn = (currentRoom && f.isOnline) ? `<button class="btn btn-small btn-secondary" onclick="window.__inviteFriend('${f.id}')">Invite</button>` : '';
      return `<div class="friend-item"><div class="friend-item-avatar">${AVATAR_MAP[f.avatar]||'⚔️'}<span class="friend-item-dot ${f.isOnline?'online':'offline'}"></span></div><div class="friend-item-info"><span class="friend-item-name">${esc(f.displayName||f.username)}</span><span class="friend-item-tag">${esc(f.userTag||'')}</span></div><div class="friend-item-actions">${inviteBtn}</div></div>`;
    }).join('');
  }

  function renderSearchResults(users) {
    if (!users.length) { els.searchResults.innerHTML = '<div class="search-results-empty">No users found</div>'; return; }
    els.searchResults.innerHTML = users.map(u => `<div class="search-result-item" onclick="window.__addFriend('${esc(u.userTag)}')"><span class="search-result-avatar">${AVATAR_MAP[u.avatar]||'⚔️'}</span><div class="search-result-info"><span class="search-result-name">${esc(u.displayName||u.username)}</span><span class="search-result-tag">${esc(u.userTag)}</span></div><button class="btn btn-small btn-primary">Add</button></div>`).join('');
  }

  function handleRoomInvite(msg) {
    // Simple confirm for now
    if (currentRoom) return;
    const accept = confirm(`${msg.from?.displayName} invited you to room "${msg.room?.name}". Join?`);
    if (accept) sendMsg({ type: 'accept_invite', roomId: msg.room.id });
  }

  // Global handlers for onclick in rendered HTML
  window.__joinRoom = (roomId, hasPassword) => {
    if (currentRoom) { showToast('Leave your current room first', 'info'); return; }
    if (hasPassword) { const pw = prompt('Enter room password:'); if (pw === null) return; sendMsg({ type: 'join_room', roomId, password: pw }); }
    else sendMsg({ type: 'join_room', roomId });
  };
  window.__acceptFR = (id) => { sendMsg({ type: 'accept_friend_request', friendshipId: id }); pendingRequests = pendingRequests.filter(r => r.friendshipId !== id); renderFriendList(); };
  window.__declineFR = (id) => { sendMsg({ type: 'decline_friend_request', friendshipId: id }); pendingRequests = pendingRequests.filter(r => r.friendshipId !== id); renderFriendList(); };
  window.__addFriend = (tag) => { sendMsg({ type: 'send_friend_request', userTag: tag }); els.modalAddFriend.hidden = true; };
  window.__inviteFriend = (id) => sendMsg({ type: 'invite_to_room', friendId: id });

  // ─── Room Rendering ───
  function renderRoomList(roomsData) {
    els.roomCount.textContent = roomsData.length;
    els.roomListCount.textContent = `${roomsData.length} room${roomsData.length !== 1 ? 's' : ''}`;
    if (roomsData.length === 0) { els.roomList.innerHTML = ''; els.roomList.appendChild(els.roomListEmpty); els.roomListEmpty.style.display = 'flex'; return; }
    els.roomListEmpty.style.display = 'none';
    els.roomList.innerHTML = roomsData.map(room => `
      <div class="room-card ${room.status}" data-room-id="${room.id}" onclick="window.__joinRoom('${room.id}', ${room.hasPassword})">
        <div class="room-card-info">
          <div class="room-card-name">${room.hasPassword ? '<span class="lock-icon">🔒</span>' : ''}${esc(room.name)}</div>
          <div class="room-card-meta"><span>👤 ${esc(room.hostName)}</span></div>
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
        const currentServer = localStorage.getItem('crusader_server') || window.location.origin;
        // Convert http/https to ws/wss and append /relay
        relayHost = currentServer.replace(/^http/, 'ws') + '/relay';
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
    els.roomChatMessages.scrollTop = els.roomChatMessages.scrollHeight;
  }
  function clearRoomChat() { if (els.roomChatMessages) els.roomChatMessages.innerHTML = ''; }

  // ─── Game Finder ───
  async function findGame() {
    if (!window.crusaderNet) { updateGameStatus('Browser mode', 'not-found'); return; }
    updateGameStatus('Searching...', '');
    const result = await window.crusaderNet.game.find();
    if (result.found) setGamePath(result.path); else { updateGameStatus('Not found — use Browse', 'not-found'); showGamePath(null); }
  }
  async function browseGame() {
    if (!window.crusaderNet) return;
    const result = await window.crusaderNet.game.browse();
    if (result.found) { setGamePath(result.path); showToast('Game located!', 'success'); }
  }
  function setGamePath(path) { gamePath = path; updateGameStatus('Found!', 'found'); showGamePath(path); }
  function showGamePath(path) { if (path) { els.gamePath.hidden = false; els.gamePathText.textContent = path; } else { els.gamePath.hidden = true; } }
  function updateGameStatus(text, cls) {
    const icon = cls === 'found' ? '✅' : cls === 'not-found' ? '❌' : '🔍';
    els.gameStatus.className = `game-status ${cls}`;
    els.gameStatus.innerHTML = `<span class="game-status-icon">${icon}</span><span class="game-status-text">${text}</span>`;
  }

  // ─── NAT Detection ───
  async function detectNat() { if (!window.crusaderNet) return; const r = await window.crusaderNet.nat.detect(); player.natType = r.natType; sendMsg({ type: 'set_nat_type', natType: r.natType }); updatePlayerInfo(); }

  // ─── UI Helpers ───
  function showScreen(screen) { $$('.screen').forEach(s => s.classList.remove('active')); $(`#screen-${screen}`).classList.add('active'); }
  function updatePlayerInfo() {
    els.playerName.textContent = player.displayName || player.username;
    els.playerTag.textContent = player.userTag || '';
    els.playerAvatar.textContent = AVATAR_MAP[player.avatar] || '⚔️';
    const natLabel = player.natType === 'open' ? '● Direct' : player.natType === 'relay' ? '● Relay' : '● Detecting...';
    const natClass = player.natType === 'open' ? 'open' : player.natType === 'relay' ? 'relay' : 'unknown';
    els.playerNat.innerHTML = `<span class="nat-badge ${natClass}">${natLabel}</span>`;
  }
  function updateConnectionStatus(status) {
    const dot = els.connectionStatus.querySelector('.status-dot');
    const text = els.connectionStatus.querySelector('.status-text');
    dot.className = `status-dot ${status === 'connected' ? 'connected' : status === 'error' ? 'error' : ''}`;
    text.textContent = status === 'connected' ? 'Connected to server' : status === 'error' ? 'Disconnected' : 'Connecting...';
  }
  function showToast(message, type = 'info') {
    const toast = document.createElement('div'); toast.className = `toast ${type}`; toast.textContent = message;
    els.toastContainer.appendChild(toast); setTimeout(() => { toast.style.opacity = '0'; setTimeout(() => toast.remove(), 300); }, 4000);
  }
  function esc(str) { const d = document.createElement('div'); d.textContent = str; return d.innerHTML; }

  document.addEventListener('DOMContentLoaded', init);
})();
