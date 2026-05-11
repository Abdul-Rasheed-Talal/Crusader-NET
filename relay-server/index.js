/**
 * CrusaderNet Relay Server
 * 
 * Forwards game packets between players in the same channel via WebSocket.
 * Each game room gets a unique channel ID. Players connect, join a channel,
 * and all packets are forwarded to other players in the same channel.
 * 
 * Protocol:
 *   1. Client connects via WebSocket
 *   2. Client sends text message: "JOIN:<channelId>"
 *   3. Server responds: "OK" (or "ERROR:<reason>")
 *   4. After handshake, all binary messages are forwarded to other channel members
 *   5. Text messages are reserved for control (e.g., "LEAVE", "PING")
 */

const http = require('http');
const { WebSocketServer } = require('ws');

const PORT = parseInt(process.env.PORT) || 4000;
const MAX_CHANNEL_SIZE = 8; // Max players per game
const CHANNEL_CLEANUP_INTERVAL = 30000; // 30 seconds

// Channel storage: channelId → Set of WebSocket connections
const channels = new Map();

// Track per-socket state
const socketState = new WeakMap();

// ─── HTTP Server (health check + WebSocket upgrade) ───

const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url === '/health') {
    const stats = {
      status: 'ok',
      service: 'crusadernet-relay',
      channels: channels.size,
      totalConnections: Array.from(channels.values()).reduce((sum, ch) => sum + ch.size, 0),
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

const wss = new WebSocketServer({ server });

wss.on('connection', (ws, req) => {
  const clientIp = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
  
  // Initialize socket state
  socketState.set(ws, {
    channelId: null,
    joined: false,
    ip: clientIp,
    connectedAt: Date.now(),
  });

  console.log(`[RELAY] New connection from ${clientIp}`);

  ws.on('message', (data, isBinary) => {
    const state = socketState.get(ws);

    // ─── Handshake phase (text messages only) ───
    if (!state.joined) {
      if (isBinary) {
        ws.send('ERROR:Must send JOIN command first');
        return;
      }

      const message = data.toString().trim();

      if (message.startsWith('JOIN:')) {
        const channelId = message.slice(5).trim();

        if (!channelId || channelId.length > 64) {
          ws.send('ERROR:Invalid channel ID');
          return;
        }

        // Create channel if it doesn't exist
        if (!channels.has(channelId)) {
          channels.set(channelId, new Set());
        }

        const channel = channels.get(channelId);

        // Check channel capacity
        if (channel.size >= MAX_CHANNEL_SIZE) {
          ws.send('ERROR:Channel full');
          return;
        }

        // Join the channel
        channel.add(ws);
        state.channelId = channelId;
        state.joined = true;

        ws.send('OK');
        console.log(`[RELAY] Client ${clientIp} joined channel ${channelId} (${channel.size} members)`);
        return;
      }

      if (message === 'PING') {
        ws.send('PONG');
        return;
      }

      ws.send('ERROR:Expected JOIN:<channelId>');
      return;
    }

    // ─── Game data phase (forward to channel peers) ───
    
    // Handle control messages
    if (!isBinary) {
      const message = data.toString().trim();
      if (message === 'PING') {
        ws.send('PONG');
        return;
      }
      if (message === 'LEAVE') {
        removeFromChannel(ws);
        state.joined = false;
        ws.send('LEFT');
        return;
      }
      return; // Ignore other text messages in game phase
    }

    // Forward binary game data to all other peers in the channel
    const channel = channels.get(state.channelId);
    if (!channel) return;

    for (const peer of channel) {
      if (peer !== ws && peer.readyState === 1) { // WebSocket.OPEN = 1
        peer.send(data, { binary: true });
      }
    }
  });

  ws.on('close', () => {
    const state = socketState.get(ws);
    if (state) {
      console.log(`[RELAY] Client ${state.ip} disconnected from channel ${state.channelId}`);
      removeFromChannel(ws);
    }
  });

  ws.on('error', (err) => {
    console.error(`[RELAY] WebSocket error:`, err.message);
    ws.terminate();
  });
});

// ─── Helpers ───

function removeFromChannel(ws) {
  const state = socketState.get(ws);
  if (!state || !state.channelId) return;

  const channel = channels.get(state.channelId);
  if (channel) {
    channel.delete(ws);
    console.log(`[RELAY] Channel ${state.channelId}: ${channel.size} members remaining`);
    
    // Clean up empty channels
    if (channel.size === 0) {
      channels.delete(state.channelId);
      console.log(`[RELAY] Channel ${state.channelId} removed (empty)`);
    }
  }

  state.channelId = null;
}

// Periodic cleanup of stale channels (safety net)
setInterval(() => {
  for (const [channelId, members] of channels) {
    // Remove dead sockets
    for (const ws of members) {
      if (ws.readyState !== 1) { // Not OPEN
        members.delete(ws);
      }
    }
    // Remove empty channels
    if (members.size === 0) {
      channels.delete(channelId);
      console.log(`[RELAY] Cleanup: removed stale channel ${channelId}`);
    }
  }
}, CHANNEL_CLEANUP_INTERVAL);

// ─── Start ───

server.listen(PORT, () => {
  console.log(`
╔══════════════════════════════════════════════╗
║         CrusaderNet Relay Server             ║
║         Port: ${String(PORT).padEnd(30)}║
║         Status: READY                        ║
╚══════════════════════════════════════════════╝
  `);
});
