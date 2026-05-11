/**
 * CrusaderNet — DirectPlay Tunnel
 * 
 * The core innovation: intercepts Stronghold Crusader's DirectPlay traffic
 * and forwards it through the relay server via WebSocket.
 * 
 * Flow:
 *   1. Connects to relay server via WebSocket
 *   2. Sends JOIN:<channelId> handshake
 *   3. Starts a local TCP server on 127.0.0.1:2300
 *   4. Crusader connects to localhost:2300 (thinks it's a LAN game)
 *   5. All traffic: Crusader ↔ localhost ↔ WebSocket ↔ Relay ↔ Other players
 */

const net = require('net');
const WebSocket = require('ws');

let relayWs = null;
let localServer = null;
let crusaderSocket = null;

const LOCAL_PORT = 2300;
const LOCAL_HOST = '127.0.0.1';

/**
 * Start the tunnel
 * @param {string} relayHost - WebSocket URL of the relay server
 * @param {string} channelId - Unique channel ID for this game room
 * @returns {Promise<number>} The local port Crusader should connect to
 */
function startTunnel(relayHost, channelId) {
  return new Promise((resolve, reject) => {
    // Clean up any existing tunnel
    stopTunnel();

    console.log(`[TUNNEL] Connecting to relay: ${relayHost}`);
    console.log(`[TUNNEL] Channel: ${channelId}`);

    // Connect to relay server via WebSocket
    relayWs = new WebSocket(relayHost);

    relayWs.on('open', () => {
      console.log('[TUNNEL] Connected to relay, sending handshake...');
      relayWs.send(`JOIN:${channelId}`);
    });

    let handshakeComplete = false;

    relayWs.on('message', (data, isBinary) => {
      // Handle handshake response
      if (!handshakeComplete) {
        const response = data.toString().trim();
        if (response === 'OK') {
          handshakeComplete = true;
          console.log('[TUNNEL] Handshake complete, starting local server...');
          startLocalServer(resolve, reject);
        } else {
          reject(new Error(`Relay handshake failed: ${response}`));
          stopTunnel();
        }
        return;
      }

      // Forward relay data to Crusader's local connection
      if (isBinary && crusaderSocket && !crusaderSocket.destroyed) {
        crusaderSocket.write(data);
      }
    });

    relayWs.on('error', (err) => {
      console.error('[TUNNEL] Relay connection error:', err.message);
      if (!handshakeComplete) {
        reject(new Error(`Cannot connect to relay server: ${err.message}`));
      }
    });

    relayWs.on('close', () => {
      console.log('[TUNNEL] Relay connection closed');
    });
  });
}

/**
 * Start the local TCP server that Crusader connects to
 */
function startLocalServer(resolve, reject) {
  localServer = net.createServer((socket) => {
    console.log('[TUNNEL] Crusader connected to local tunnel!');
    crusaderSocket = socket;

    // Forward Crusader's DirectPlay packets to relay
    socket.on('data', (packet) => {
      if (relayWs && relayWs.readyState === WebSocket.OPEN) {
        relayWs.send(packet, { binary: true });
      }
    });

    socket.on('close', () => {
      console.log('[TUNNEL] Crusader disconnected from tunnel');
      crusaderSocket = null;
    });

    socket.on('error', (err) => {
      console.error('[TUNNEL] Crusader socket error:', err.message);
    });
  });

  localServer.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[TUNNEL] Port ${LOCAL_PORT} already in use!`);
      reject(new Error(`Port ${LOCAL_PORT} is already in use. Close any other games or tunnels first.`));
    } else {
      reject(err);
    }
  });

  localServer.listen(LOCAL_PORT, LOCAL_HOST, () => {
    console.log(`[TUNNEL] Local server listening on ${LOCAL_HOST}:${LOCAL_PORT}`);
    console.log('[TUNNEL] Ready for Crusader to connect!');
    resolve(LOCAL_PORT);
  });
}

/**
 * Stop the tunnel and clean up all connections
 */
function stopTunnel() {
  if (crusaderSocket) {
    crusaderSocket.destroy();
    crusaderSocket = null;
  }

  if (localServer) {
    localServer.close();
    localServer = null;
  }

  if (relayWs) {
    if (relayWs.readyState === WebSocket.OPEN) {
      relayWs.send('LEAVE');
    }
    relayWs.terminate();
    relayWs = null;
  }

  console.log('[TUNNEL] Tunnel stopped');
}

module.exports = { startTunnel, stopTunnel };
