/**
 * CrusaderNet — Game Launcher
 * 
 * Launches Stronghold Crusader and points it to the local tunnel address.
 */

const { spawn } = require('child_process');
const path = require('path');

/**
 * Launch Stronghold Crusader
 * @param {string} exePath - Full path to the Crusader executable
 * @param {object} options - Launch options
 * @param {boolean} options.isHost - Whether this player is the host
 * @param {string} options.connectTo - IP to connect to (default: 127.0.0.1 for tunnel)
 */
function launchCrusader(exePath, options = {}) {
  const { isHost = false, connectTo = '127.0.0.1' } = options;

  console.log(`[LAUNCHER] Starting Stronghold Crusader...`);
  console.log(`[LAUNCHER] Path: ${exePath}`);
  console.log(`[LAUNCHER] Mode: ${isHost ? 'Host' : 'Join'}`);

  // Build launch arguments
  // Some versions of DirectPlay games support passing the IP directly
  // or forcing multiplayer mode, though Crusader is picky.
  const args = [];
  if (!isHost && connectTo) {
    // Try passing IP as first argument (common for some DP games)
    args.push(connectTo);
  }
  
  const cwd = path.dirname(exePath);

  console.log(`[LAUNCHER] Executing: "${exePath}" ${args.join(' ')}`);

  const child = spawn(exePath, args, {
    detached: true,
    stdio: 'ignore',
    cwd,
  });

  child.unref();
  
  child.on('error', (err) => {
    console.error('[LAUNCHER] Failed to start game:', err.message);
  });

  console.log('[LAUNCHER] Game process started successfully');
}

module.exports = { launchCrusader };
