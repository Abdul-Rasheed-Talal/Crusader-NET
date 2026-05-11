/**
 * CrusaderNet — NAT Detection
 * 
 * Determines whether the player has an open or strict NAT.
 * - Open NAT: Can receive incoming connections (direct P2P possible)
 * - Strict NAT: Cannot receive incoming connections (relay required)
 * 
 * Detection method:
 *   1. Open a TCP server on a random port
 *   2. Report the port to the lobby server
 *   3. Lobby asks the relay to attempt a connection back
 *   4. If connection succeeds → Open NAT
 *   5. If connection times out → Strict NAT (relay mode)
 * 
 * For Phase 1 MVP, we do a simplified local-only check.
 * Full STUN-based detection will be added in Phase 2.
 */

const net = require('net');
const { networkInterfaces } = require('os');

const NAT_TEST_TIMEOUT = 5000; // 5 seconds

/**
 * Detect NAT type
 * @returns {Promise<{ natType: string, localIp: string }>}
 */
async function detectNat() {
  const localIp = getLocalIp();
  
  // Phase 1: Simple heuristic
  // Check if we can bind to common DirectPlay ports
  // Real NAT detection requires an external server to probe back
  try {
    const port = await testPortBind(2300);
    return {
      natType: 'unknown', // Will be determined by server probe in Phase 2
      localIp,
      canBindPort: true,
      testedPort: port,
    };
  } catch (err) {
    return {
      natType: 'relay', // Port conflict — likely strict NAT or another app
      localIp,
      canBindPort: false,
      error: err.message,
    };
  }
}

/**
 * Test if we can bind to a specific port
 */
function testPortBind(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    
    server.on('error', (err) => {
      reject(err);
    });

    server.listen(port, '0.0.0.0', () => {
      const actualPort = server.address().port;
      server.close(() => {
        resolve(actualPort);
      });
    });

    setTimeout(() => {
      server.close();
      reject(new Error('Port bind test timed out'));
    }, NAT_TEST_TIMEOUT);
  });
}

/**
 * Get the local IP address (non-loopback IPv4)
 */
function getLocalIp() {
  const interfaces = networkInterfaces();
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

module.exports = { detectNat };
