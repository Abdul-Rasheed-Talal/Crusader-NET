# CrusaderNet — Full Development Plan
### A Dedicated Multiplayer Platform for Stronghold Crusader
### Total Cost: $0.00 — No Credit Card Required

---

## Understanding the Problems First

### Problem 1: The "Italic" Issue (Network Connectivity Failure)

In GameRanger, when a player's name appears in **italic**, it means GameRanger cannot establish
a direct peer-to-peer connection to that player. This is a **NAT/Firewall/Port problem** — not
a graphics problem, not a font problem.

**Why it happens:**
- Stronghold Crusader uses **Microsoft DirectPlay** (a DirectX 9 technology from 2001) for networking
- DirectPlay requires specific ports open for **incoming** connections:
  - TCP/UDP ports **2300–2400**
  - TCP port **47624**
  - The Windows system process `dpnsvr.exe` must be allowed through the firewall
- Most modern home routers use **NAT (Network Address Translation)**, which blocks all unsolicited incoming traffic by default
- Most modern Windows installs have **Windows Firewall** blocking these ports automatically
- The player with the italic name cannot receive incoming connections → the game session never starts → "Waiting for Host" forever

**Why GameRanger fails to fix it:**
GameRanger tries to establish a direct peer-to-peer connection between players. If either player
is behind a strict NAT or firewall, the connection fails. GameRanger shows the italic name as a
warning but offers no automatic fix — the player must manually configure their router, which most
people cannot do. This is exactly why so many players are stuck.

**How CrusaderNet fixes it permanently:**
Every player connects **outbound** to our relay server on port 443 (standard HTTPS port — never
blocked by any home router or firewall). The relay forwards game traffic between players. No player
ever needs to open any port. No italic names. Ever. The app handles everything silently and automatically.

---

### Problem 2: Lag

**Why GameRanger has lag:**
- GameRanger uses peer-to-peer tunneling — all game traffic is routed through the host's connection
- If the host has slow upload speed, every other player suffers equally
- Players on different continents connect directly, adding geographic distance latency
- GameRanger servers only coordinate the lobby; actual game packets take the worst possible path

**How CrusaderNet reduces lag:**
- Our relay server routes traffic through a central point — not through the host's home connection
- **UDP hole punching** is attempted first: if both players have open NATs, a direct connection is used (lowest possible latency)
- If direct connection fails (one player has strict NAT), relay takes over seamlessly — still faster than GameRanger's P2P through a slow host upload
- Packet compression (zlib) reduces the size of game data sent through the relay
- Real measured ping displayed per room so players can join the lowest-lag game

---

## Full Architecture

```
┌──────────────────────────────────────────────────────────────────┐
│                        PLAYER MACHINES                           │
│                                                                  │
│  [Stronghold Crusader.exe]    [Stronghold Crusader.exe]          │
│         │ DirectPlay                  │ DirectPlay               │
│         ▼                            ▼                           │
│  [CrusaderNet Client]         [CrusaderNet Client]               │
│  (Electron app)               (Electron app)                     │
│         │ outbound port 443           │ outbound port 443        │
└─────────┼───────────────────────────-┼──────────────────────────┘
          │                            │
          ▼                            ▼
┌──────────────────────────────────────────────────────────────────┐
│                      FREE CLOUD SERVERS                          │
│                                                                  │
│  ┌──────────────────────┐     ┌──────────────────────────────┐  │
│  │   LOBBY SERVER        │     │      RELAY SERVER             │  │
│  │   (Koyeb — free)     │     │   (Back4app — free)          │  │
│  │                      │     │                              │  │
│  │  - Player accounts   │     │  - Game packet forwarding    │  │
│  │  - Room listings     │────►│  - Channel management        │  │
│  │  - Global chat       │     │  - Packet compression        │  │
│  │  - NAT detection     │     │  - Port 443 (never blocked)  │  │
│  └──────────────────────┘     └──────────────────────────────┘  │
│            │                                                     │
│            ▼                                                     │
│  ┌──────────────────────┐                                        │
│  │   DATABASE            │                                       │
│  │  (Supabase — free)   │                                        │
│  │                      │                                        │
│  │  - Players table     │                                        │
│  │  - Rooms table       │                                        │
│  │  - Chat history      │                                        │
│  └──────────────────────┘                                        │
└──────────────────────────────────────────────────────────────────┘
          │
          ▼
┌─────────────────────────────┐
│   APP DISTRIBUTION          │
│   (GitHub Releases — free)  │
│   CrusaderNet-Setup.exe     │
└─────────────────────────────┘
```

---

## Free Hosting Stack (Verified — No Credit Card)

| Component | Free Service | Limits | Good Enough? |
|---|---|---|---|
| Lobby Server | **Koyeb** | 512MB RAM, always-on, never sleeps | Yes — lobby is lightweight |
| Relay Server | **Back4app** | 256MB RAM, 100GB transfer/month | Yes — DirectPlay packets are tiny |
| Database | **Supabase** | 500MB PostgreSQL | Yes — player data is small |
| App Downloads | **GitHub Releases** | Unlimited, free forever | Yes |
| Source Code | **GitHub** | Free public repos | Yes |
| SSL/HTTPS | Auto from Koyeb/Back4app | Free Let's Encrypt | Yes |
| Domain/URL | Free subdomain from Koyeb | e.g. crusadernet.koyeb.app | Yes to start |

**Total monthly cost: $0.00 — Credit card required: Never**

---

## Component 1: Lobby Server

Deployed on **Koyeb** (free, always-on, no credit card).

**What it does:**
- Manages player accounts (register, login with bcrypt-hashed passwords)
- Maintains the live room list — players see all open games in real time via WebSocket
- Handles global chat
- Tests each player's NAT type on login and stores the result
- Tells the relay server to open a channel when a game room is created
- Sends the game start signal with relay address + channel ID to all players in the room

**Technology:** Node.js + `ws` (WebSocket library) + Supabase client

**WebSocket message protocol:**

```
Client → Server:
  { type: "register", username, password }
  { type: "login", username, password }
  { type: "create_room", name, map, maxPlayers, password? }
  { type: "join_room", roomId, password? }
  { type: "leave_room" }
  { type: "start_game" }          ← host only
  { type: "chat", message }
  { type: "ping" }                ← sent every 5s for latency measurement

Server → Client:
  { type: "login_ok", playerId, username, natType }
  { type: "login_fail", reason }
  { type: "room_list", rooms: [...] }
  { type: "room_updated", room }
  { type: "player_joined_room", roomId, player }
  { type: "player_left_room", roomId, playerId }
  { type: "chat_message", from, message, timestamp }
  { type: "game_starting", relayHost, relayPort, channelId }
  { type: "pong", serverTime }    ← client calculates round-trip ping
```

**Database schema (Supabase / PostgreSQL):**

```sql
-- Players
CREATE TABLE players (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  nat_type TEXT DEFAULT 'unknown',   -- 'open' or 'relay'
  created_at TIMESTAMPTZ DEFAULT now()
);

-- Rooms (active only — deleted when closed)
CREATE TABLE rooms (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  host_id UUID REFERENCES players(id),
  map_name TEXT NOT NULL,
  max_players INTEGER DEFAULT 4,
  current_players INTEGER DEFAULT 1,
  password_hash TEXT,                -- NULL = public room
  status TEXT DEFAULT 'open',        -- 'open', 'ingame', 'closed'
  relay_channel_id TEXT,
  created_at TIMESTAMPTZ DEFAULT now()
);

-- Who is currently in which room
CREATE TABLE room_members (
  room_id UUID REFERENCES rooms(id) ON DELETE CASCADE,
  player_id UUID REFERENCES players(id),
  joined_at TIMESTAMPTZ DEFAULT now(),
  PRIMARY KEY (room_id, player_id)
);

-- Global chat (keep last 200 messages)
CREATE TABLE chat_messages (
  id SERIAL PRIMARY KEY,
  player_id UUID REFERENCES players(id),
  username TEXT,
  message TEXT,
  sent_at TIMESTAMPTZ DEFAULT now()
);
```

---

## Component 2: Relay Server

Deployed on **Back4app** (free, no credit card, 100GB/month transfer).

**What it does:**
- Listens on port 443 for incoming TCP connections from CrusaderNet clients
- Each game room gets a unique **channel ID** (e.g. `a3f9bc`)
- When a client connects, it sends its channel ID — server puts it into that channel
- Every packet from one client is forwarded to all other clients in the same channel
- Empty channels are cleaned up automatically

**Why this solves the italic problem:**
Clients connect **outbound** on port 443 — which routers and firewalls never block.
No player needs to open any inbound port. Ever.

**Technology:** Node.js + `net` module (raw TCP — fastest for packet forwarding)

**Core relay logic:**

```javascript
// relay/index.js
const net = require('net');
const channels = new Map(); // channelId → Set of sockets

net.createServer((socket) => {
  let channelId = null;
  let buffer = '';

  socket.on('data', (data) => {
    if (!channelId) {
      // First message is handshake: "JOIN:channelId\n"
      buffer += data.toString();
      if (buffer.includes('\n')) {
        const line = buffer.split('\n')[0];
        if (line.startsWith('JOIN:')) {
          channelId = line.slice(5).trim();
          if (!channels.has(channelId)) channels.set(channelId, new Set());
          channels.get(channelId).add(socket);
          socket.write('OK\n');
        }
        buffer = '';
      }
      return;
    }
    // Forward to all other players in the channel
    channels.get(channelId)?.forEach(peer => {
      if (peer !== socket && !peer.destroyed) peer.write(data);
    });
  });

  socket.on('close', () => {
    if (channelId && channels.has(channelId)) {
      channels.get(channelId).delete(socket);
      if (channels.get(channelId).size === 0) channels.delete(channelId);
    }
  });

  socket.on('error', () => socket.destroy());

}).listen(process.env.PORT || 443);
```

---

## Component 3: Desktop Client (Electron App)

Downloaded from **GitHub Releases** as a Windows `.exe` installer.

**Technology:** Electron — same tech used by Discord, VS Code, Slack, WhatsApp Desktop.

**Why Electron:**
- Can access the Windows network stack (needed for the DirectPlay tunnel)
- Can launch external programs (Stronghold Crusader.exe)
- Auto-update system built in (checks GitHub Releases on startup)
- The lobby UI we already designed works directly inside it
- One command builds a professional Windows installer (.exe)

**Full folder structure:**

```
crusadernet-client/
│
├── package.json              ← Electron + all dependencies
├── main.js                   ← Main process (OS-level Node.js)
├── preload.js                ← Secure bridge: UI ↔ main process
│
├── renderer/                 ← The visible UI (runs in Chromium)
│   ├── index.html            ← Main window
│   ├── lobby.js              ← Rooms, chat, join/host logic
│   └── style.css             ← Medieval theme (already designed)
│
├── tunnel/
│   ├── tunnel.js             ← Intercepts DirectPlay → forwards to relay
│   ├── nat-detect.js         ← Tests if player is open or strict NAT
│   └── holepunch.js          ← Tries direct P2P before falling back to relay
│
├── game/
│   ├── finder.js             ← Finds Stronghold Crusader.exe (Steam/GOG/registry)
│   └── launcher.js           ← Launches the game pointed at 127.0.0.1
│
└── build/                    ← electron-builder output config
```

**How the tunnel works step by step:**

```
1. Player clicks "Join Room" in lobby
   ↓
2. Lobby server sends: { relayHost, relayPort, channelId }
   ↓
3. tunnel.js connects to relay server on port 443
   Sends handshake: "JOIN:a3f9bc\n"
   Receives: "OK\n"
   ↓
4. tunnel.js starts a local TCP server on 127.0.0.1:2300
   (This is the fake local host Crusader will connect to)
   ↓
5. launcher.js starts Stronghold Crusader.exe
   Game connects to 127.0.0.1 — it thinks host is on localhost
   ↓
6. Crusader sends DirectPlay packets → 127.0.0.1:2300
   tunnel.js receives them → forwards to relay server
   ↓
7. Relay forwards packets to all other players in the channel
   ↓
8. Return packets: relay → tunnel → 127.0.0.1 → Crusader
   The game never knows it is talking through the internet
```

**Tunnel code:**

```javascript
// tunnel/tunnel.js
const net = require('net');

function startTunnel(relayHost, relayPort, channelId, onReady) {
  const relay = net.connect(relayPort, relayHost, () => {
    relay.write(`JOIN:${channelId}\n`);
  });

  relay.once('data', (data) => {
    if (data.toString().trim() !== 'OK') return;

    const localServer = net.createServer((crusaderSocket) => {
      crusaderSocket.on('data', (packet) => relay.write(packet));
      relay.on('data', (packet) => {
        if (!crusaderSocket.destroyed) crusaderSocket.write(packet);
      });
      crusaderSocket.on('error', () => {});
    });

    localServer.listen(2300, '127.0.0.1', onReady);
  });

  relay.on('error', (err) => console.error('Relay error:', err.message));
}

module.exports = { startTunnel };
```

**Game finder + launcher:**

```javascript
// game/finder.js
const fs = require('fs');
const path = require('path');

const KNOWN_PATHS = [
  'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Stronghold Crusader HD',
  'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Stronghold Crusader Extreme',
  'C:\\Program Files\\Firefly Studios\\Stronghold Crusader',
  'C:\\GOG Games\\Stronghold Crusader HD',
  'D:\\Games\\Stronghold Crusader HD',
];

function findCrusader() {
  for (const dir of KNOWN_PATHS) {
    for (const exe of ['Stronghold Crusader.exe', 'Stronghold_Crusader_HD.exe']) {
      const full = path.join(dir, exe);
      if (fs.existsSync(full)) return full;
    }
  }
  return null; // prompt user to browse manually
}

// game/launcher.js
const { spawn } = require('child_process');

function launchCrusader(exePath) {
  spawn(exePath, ['/join', '127.0.0.1'], { detached: true, stdio: 'ignore' });
}

module.exports = { findCrusader, launchCrusader };
```

---

## Component 4: NAT Detection (The Real Italic Fix)

On login, CrusaderNet automatically tests the player's NAT type in the background — silently,
before they try to join any game.

**How the test works:**
1. Lobby server asks the relay to attempt a connection back to the player's IP on port 2300
2. Succeeds → player has **open NAT** → direct P2P possible (lowest latency)
3. Fails → player has **strict NAT** → relay mode activated automatically

**Stored in the database. Shown in the UI:**
- 🟢 **Direct** — connects directly (best ping)
- 🔵 **Relay** — uses relay server (slightly higher ping, but zero failure rate)

GameRanger shows an italic name and says "fix it yourself."
CrusaderNet detects the problem and routes around it automatically.
Players with strict NAT never even know they have an issue — their game just works.

**No player ever needs to:**
- Open ports on their router
- Change Windows Firewall settings
- Touch any network configuration at all

---

## Component 5: Anti-Lag Features

**1. Relay routing (biggest improvement)**
Game traffic goes through the relay server instead of the host's home connection. A host
with slow upload no longer bottlenecks all other players.

**2. Packet compression**
DirectPlay game state packets are highly compressible. Compressing with zlib before relay
forwarding reduces bandwidth usage and latency.

```javascript
const zlib = require('zlib');
// Compress before sending to relay:
const compressed = zlib.deflateSync(packet);
relay.write(compressed);
// Decompress after receiving:
const original = zlib.inflateSync(data);
crusaderSocket.write(original);
```

**3. Real ping display**
Lobby shows actual measured round-trip ping from the player to each room's relay channel.
Players pick the room with the lowest latency for them specifically.

**4. UDP hole punching (Phase 2)**
Before using the relay, the client attempts a direct UDP connection between players.
If both have moderately open NATs (common for most home users), this succeeds and
the relay is bypassed entirely — giving the absolute lowest possible latency.

---

## Development Phases

### Phase 1 — Core MVP (4–6 weeks)
Everything needed to actually play a multiplayer game end-to-end.

- [ ] Supabase database schema created (players, rooms, chat tables)
- [ ] Relay server (Node.js, Back4app deployment)
- [ ] Lobby server (Node.js + ws, Koyeb deployment)
- [ ] Electron client shell (main.js, window, preload bridge)
- [ ] DirectPlay tunnel (localhost intercept → relay forward)
- [ ] Stronghold Crusader auto-finder and launcher
- [ ] Lobby UI wired to WebSocket (the design we already built)
- [ ] Basic NAT detection on login
- [ ] Windows installer (electron-builder → CrusaderNet-Setup.exe)
- [ ] GitHub Release with download link

### Phase 2 — Polish (2–3 weeks)
Making it feel professional and reliable.

- [ ] UDP hole punching (try direct before relay)
- [ ] Packet compression (zlib)
- [ ] Real-time ping measurement per room
- [ ] Password-protected rooms
- [ ] Friend list (add/remove, see online status)
- [ ] Auto-update (checks GitHub Releases on startup)
- [ ] Reconnect logic if relay drops mid-game
- [ ] Clear error messages (game not found, connection failed, etc.)

### Phase 3 — Community (ongoing)
Growing the player base.

- [ ] Player stats (wins, losses, games played)
- [ ] Leaderboard
- [ ] In-game overlay (current ping, player list)
- [ ] Discord rich presence ("Playing Stronghold Crusader")
- [ ] Second relay region if Back4app limits are hit
- [ ] Spectator mode

---

## Full Tech Stack Summary

| Component | Technology | Hosted On | Cost |
|---|---|---|---|
| Lobby Server | Node.js + ws | Koyeb | $0, no card |
| Relay Server | Node.js + net | Back4app | $0, no card |
| Database | PostgreSQL | Supabase | $0, no card |
| Desktop App | Electron | Runs locally | $0 |
| App Installer | electron-builder | — | $0 |
| Downloads | GitHub Releases | GitHub | $0 |
| SSL | Let's Encrypt (auto) | Koyeb / Back4app | $0 |
| **TOTAL** | | | **$0.00** |

---

## Deployment Steps (When Ready to Go Live)

### Database → Supabase
1. supabase.com → New Project (no card)
2. Run the SQL schema → tables created
3. Copy the connection string for the lobby server

### Relay Server → Back4app
1. Push relay code to GitHub
2. back4app.com → Web Deployment → Connect GitHub
3. Set `PORT` environment variable
4. Deploy → get URL like `crusadernet-relay.b4a.run`

### Lobby Server → Koyeb
1. Push lobby code to GitHub
2. koyeb.com → New App → Connect GitHub repo
3. Set environment variables: `SUPABASE_URL`, `SUPABASE_KEY`, `RELAY_URL`
4. Deploy → get URL like `crusadernet.koyeb.app`

### Desktop Client → GitHub Releases
1. Update lobby + relay URLs in client config
2. `npm run build` → electron-builder → `CrusaderNet-Setup.exe`
3. GitHub → New Release → upload the `.exe`
4. Share the download link with players

---

## Code Writing Order

This is the exact sequence we will follow so each piece builds on the last:

1. **Supabase schema** — create tables first, everything depends on the DB
2. **Relay server** — simplest component, pure Node.js, no DB needed
3. **Lobby server** — connects to Supabase + talks to relay
4. **Electron main.js** — desktop app shell
5. **Tunnel module** — DirectPlay interceptor (the core innovation)
6. **Game finder + launcher** — finds Crusader.exe and starts it
7. **Lobby UI wired up** — connect the already-designed UI to WebSocket
8. **NAT detection** — runs on login, stores and displays result
9. **Build + installer** — package into CrusaderNet-Setup.exe
10. **Deploy all three servers** — Supabase + Back4app + Koyeb

---

## CrusaderNet vs GameRanger — Final Comparison

| Feature | GameRanger | CrusaderNet |
|---|---|---|
| Italic / broken connection | Player fixes manually (most fail) | Auto-detected, auto-routed via relay |
| Port forwarding required | Yes, for all hosts | Never, for anyone |
| Traffic routing | Through host's home connection | Through relay server |
| NAT handling | None — just italic | Silent automatic relay fallback |
| Game support | 600+ games (generic) | Stronghold Crusader only (optimized) |
| Connection status shown | Confusing italic font | Clear 🟢 Direct / 🔵 Relay badge |
| Packet compression | No | Yes (zlib) |
| Cost to players | Free | Free |
| Cost to run per month | Unknown | **$0.00** |
| Credit card to host | Unknown | **Never** |
