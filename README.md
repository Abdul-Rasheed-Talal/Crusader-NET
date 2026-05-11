# CrusaderNet

⚔️ **Dedicated Multiplayer Platform for Stronghold Crusader**

CrusaderNet lets you play Stronghold Crusader multiplayer over the internet with friends through a custom lobby, relay tunnel, and desktop client.

## Features

- 🏰 **Lobby System** — Create/join rooms, see who's online
- 👥 **Friend System** — Add friends, see online status, invite to rooms
- 💬 **Chat** — Global chat and room-specific chat
- 🎮 **Auto Game Finder** — Detects Stronghold Crusader installation
- 🔒 **Password Protected Rooms** — Optional room passwords
- 👤 **User Profiles** — Nicknames, avatars, searchable tags
- 🌐 **Easy Connect** — Friends just paste one server address

## Quick Start (For Players)

1. Download `CrusaderNet-Setup-1.0.0.exe` from [Releases](../../releases)
2. Install and open CrusaderNet
3. Click **🌐 Server Address** at the bottom of the login screen
4. Paste the server address the host shared with you
5. Create an account and play!

## Quick Start (For Hosts)

1. Clone this repo
2. Run `start.bat` to start all servers
3. Install [ngrok](https://ngrok.com) (free) and run `start-ngrok.bat`
4. Share the ngrok URL with your friends
5. Build the installer: `cd client && npm run build`

## Architecture

```
Electron Client ←→ Lobby Server (Node.js/WS) ←→ Supabase (PostgreSQL)
       ↕
Relay Server (Node.js/WS) ←→ Game Tunnel ←→ Stronghold Crusader
```

## Tech Stack

- **Client**: Electron + HTML/CSS/JS
- **Servers**: Node.js + WebSocket (ws)
- **Database**: Supabase PostgreSQL (or in-memory for local)
- **Tunnel**: WebSocket-based TCP relay

## Project Structure

```
├── client/           # Electron desktop app
│   ├── renderer/     # UI (HTML, CSS, JS)
│   ├── tunnel/       # Network tunnel & NAT detection
│   ├── game/         # Game finder & launcher
│   └── config.json   # Server URL config (local/ngrok/production)
├── lobby-server/     # Room management, chat, friends
├── relay-server/     # Game traffic relay
├── database/         # PostgreSQL schema
├── start.bat         # One-click local startup
└── start-ngrok.bat   # Expose servers via ngrok
```

## License

MIT
