/**
 * CrusaderNet — Dual-Port DirectPlay Tunnel
 * 
 * Supports both port 2300 and 47624 to ensure Stronghold Crusader
 * sessions are visible over the internet.
 */

const net = require('net');
const WebSocket = require('ws');

let relayWs = null;
const localServers = new Map(); // port -> server
const activeSockets = new Map(); // port -> Set of sockets

const PORTS = [2300, 47624];
const LOCAL_HOST = '127.0.0.1';

/**
 * Start the tunnel
 */
function startTunnel(relayHost, channelId) {
  return new Promise((resolve, reject) => {
    stopTunnel();

    console.log(`[TUNNEL] Connecting to relay: ${relayHost}`);
    relayWs = new WebSocket(relayHost);

    relayWs.on('open', () => {
      console.log('[TUNNEL] Connected to relay, joining channel...');
      relayWs.send(`JOIN:${channelId}`);
    });

    let handshakeComplete = false;

    relayWs.on('message', (data, isBinary) => {
      if (!handshakeComplete) {
        const response = data.toString().trim();
        if (response === 'OK') {
          handshakeComplete = true;
          console.log('[TUNNEL] Handshake complete, starting local servers...');
          startLocalServers(resolve, reject);
        } else {
          reject(new Error(`Relay handshake failed: ${response}`));
          stopTunnel();
        }
        return;
      }

      // ─── Data Forwarding (Back to Game) ───
      if (isBinary && data.length > 2) {
        const targetPort = data.readUInt16BE(0);
        const payload = data.slice(2);
        
        const sockets = activeSockets.get(targetPort);
        if (sockets) {
          for (const socket of sockets) {
            if (!socket.destroyed) socket.write(payload);
          }
        }
      }
    });

    relayWs.on('error', (err) => {
      console.error('[TUNNEL] Relay error:', err.message);
      if (!handshakeComplete) reject(err);
    });
  });
}

/**
 * Start the local TCP servers for DirectPlay ports
 */
function startLocalServers(resolve, reject) {
  let boundCount = 0;

  for (const port of PORTS) {
    activeSockets.set(port, new Set());

    const server = net.createServer((socket) => {
      console.log(`[TUNNEL] Crusader connected to local port ${port}`);
      activeSockets.get(port).add(socket);
      
      socket.on('data', (packet) => {
        if (relayWs && relayWs.readyState === WebSocket.OPEN) {
          const header = Buffer.alloc(2);
          header.writeUInt16BE(port);
          relayWs.send(Buffer.concat([header, packet]), { binary: true });
        }
      });

      socket.on('close', () => {
        console.log(`[TUNNEL] Port ${port} socket closed`);
        activeSockets.get(port).delete(socket);
      });

      socket.on('error', (err) => {
        console.error(`[TUNNEL] Port ${port} socket error:`, err.message);
        activeSockets.get(port).delete(socket);
      });
    });

    server.on('error', (err) => {
      console.error(`[TUNNEL] Failed to bind port ${port}:`, err.message);
      if (err.code === 'EADDRINUSE') {
        reject(new Error(`Port ${port} is already in use.`));
      }
    });

    server.listen(port, LOCAL_HOST, () => {
      console.log(`[TUNNEL] Listening on ${LOCAL_HOST}:${port}`);
      localServers.set(port, server);
      boundCount++;
      if (boundCount === PORTS.length) resolve(PORTS[0]);
    });
  }
}

/**
 * Stop the tunnel and clean up
 */
function stopTunnel() {
  for (const [port, server] of localServers) {
    server.close();
  }
  localServers.clear();
  activeSockets.clear();

  if (relayWs) {
    relayWs.terminate();
    relayWs = null;
  }
  console.log('[TUNNEL] Tunnel stopped');
}

module.exports = { startTunnel, stopTunnel };
