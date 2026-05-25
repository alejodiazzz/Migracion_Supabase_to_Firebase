/**
 * Integration Test Global Setup
 * Runs once before all integration tests.
 * Verifies Firebase Emulators are reachable before starting.
 */

import * as http from 'http';

const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || 'localhost:8080';
const [host, portStr] = EMULATOR_HOST.split(':');
const port = parseInt(portStr || '8080', 10);

function checkEmulatorReachable(): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get({ host, port, path: '/', timeout: 5000 }, (res) => {
      resolve(true);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

module.exports = async function globalSetup() {
  console.log('\n🔌 [Integration Setup] Checking Firebase Emulator connectivity...');
  
  const isReachable = await checkEmulatorReachable();
  if (!isReachable) {
    console.error(`\n❌ Firebase Emulator NOT reachable at ${EMULATOR_HOST}`);
    console.error('   Please start the emulator before running integration tests:');
    console.error('   $ docker-compose up firebase-emulator\n');
    throw new Error(`Firebase Emulator not reachable at ${EMULATOR_HOST}`);
  }

  console.log(`✅ [Integration Setup] Emulator reachable at ${EMULATOR_HOST}\n`);
};
