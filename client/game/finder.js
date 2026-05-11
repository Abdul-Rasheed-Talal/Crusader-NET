/**
 * CrusaderNet — Game Finder
 * 
 * Automatically locates Stronghold Crusader.exe on the player's system.
 * Checks common Steam, GOG, and manual install locations, plus the Windows Registry.
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

// Known installation paths
const KNOWN_PATHS = [
  // Steam
  'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Stronghold Crusader HD',
  'C:\\Program Files (x86)\\Steam\\steamapps\\common\\Stronghold Crusader Extreme',
  'C:\\Program Files\\Steam\\steamapps\\common\\Stronghold Crusader HD',
  'D:\\Steam\\steamapps\\common\\Stronghold Crusader HD',
  'D:\\SteamLibrary\\steamapps\\common\\Stronghold Crusader HD',
  'E:\\SteamLibrary\\steamapps\\common\\Stronghold Crusader HD',
  
  // GOG
  'C:\\GOG Games\\Stronghold Crusader HD',
  'C:\\Program Files (x86)\\GOG Galaxy\\Games\\Stronghold Crusader HD',
  'D:\\GOG Games\\Stronghold Crusader HD',
  
  // Firefly Studios (original install)
  'C:\\Program Files\\Firefly Studios\\Stronghold Crusader',
  'C:\\Program Files (x86)\\Firefly Studios\\Stronghold Crusader',
  
  // Common manual install locations
  'D:\\Games\\Stronghold Crusader HD',
  'D:\\Games\\Stronghold Crusader',
  'E:\\Games\\Stronghold Crusader HD',
  'C:\\Games\\Stronghold Crusader HD',
];

// Possible executable names
const EXE_NAMES = [
  'Stronghold Crusader.exe',
  'Stronghold_Crusader_HD.exe',
  'Stronghold Crusader HD.exe',
  'Stronghold Crusader Extreme.exe',
];

/**
 * Find Stronghold Crusader executable
 * @returns {string|null} Full path to the exe, or null if not found
 */
function findCrusader() {
  console.log('[FINDER] Searching for Stronghold Crusader...');

  // Method 1: Check known paths
  for (const dir of KNOWN_PATHS) {
    for (const exe of EXE_NAMES) {
      const fullPath = path.join(dir, exe);
      if (fs.existsSync(fullPath)) {
        console.log(`[FINDER] Found at: ${fullPath}`);
        return fullPath;
      }
    }
  }

  // Method 2: Check Windows Registry (Steam)
  try {
    const registryPath = tryRegistryLookup();
    if (registryPath) {
      console.log(`[FINDER] Found via registry: ${registryPath}`);
      return registryPath;
    }
  } catch (err) {
    console.log('[FINDER] Registry lookup failed:', err.message);
  }

  // Method 3: Check Steam library folders config
  try {
    const steamPath = trySteamLibraries();
    if (steamPath) {
      console.log(`[FINDER] Found via Steam libraries: ${steamPath}`);
      return steamPath;
    }
  } catch (err) {
    console.log('[FINDER] Steam library scan failed:', err.message);
  }

  console.log('[FINDER] Stronghold Crusader not found automatically');
  return null;
}

/**
 * Check Windows Registry for Steam game install path
 */
function tryRegistryLookup() {
  try {
    // Check Steam app registry for Stronghold Crusader HD (AppID: 40970)
    const result = execSync(
      'reg query "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 40970" /v InstallLocation',
      { encoding: 'utf8', timeout: 5000 }
    );
    
    const match = result.match(/InstallLocation\s+REG_SZ\s+(.+)/);
    if (match) {
      const dir = match[1].trim();
      for (const exe of EXE_NAMES) {
        const fullPath = path.join(dir, exe);
        if (fs.existsSync(fullPath)) return fullPath;
      }
    }
  } catch (e) {
    // Try WOW6432Node for 64-bit systems
    try {
      const result = execSync(
        'reg query "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Steam App 40970" /v InstallLocation',
        { encoding: 'utf8', timeout: 5000 }
      );
      
      const match = result.match(/InstallLocation\s+REG_SZ\s+(.+)/);
      if (match) {
        const dir = match[1].trim();
        for (const exe of EXE_NAMES) {
          const fullPath = path.join(dir, exe);
          if (fs.existsSync(fullPath)) return fullPath;
        }
      }
    } catch (e2) {
      // Not found in registry
    }
  }
  return null;
}

/**
 * Scan Steam library folders for the game
 */
function trySteamLibraries() {
  const steamConfigPath = 'C:\\Program Files (x86)\\Steam\\steamapps\\libraryfolders.vdf';
  
  if (!fs.existsSync(steamConfigPath)) return null;

  const content = fs.readFileSync(steamConfigPath, 'utf8');
  
  // Parse VDF format (simple regex for paths)
  const pathMatches = content.matchAll(/"path"\s+"([^"]+)"/g);
  
  for (const match of pathMatches) {
    const libraryPath = match[1].replace(/\\\\/g, '\\');
    const crusaderPath = path.join(libraryPath, 'steamapps', 'common', 'Stronghold Crusader HD');
    
    for (const exe of EXE_NAMES) {
      const fullPath = path.join(crusaderPath, exe);
      if (fs.existsSync(fullPath)) return fullPath;
    }
  }
  
  return null;
}

module.exports = { findCrusader };
