/**
 * Jest configuration for Integration Tests.
 * These tests run against live Firebase Emulators.
 * 
 * Prerequisites:
 *   1. Start Firebase Emulators: docker-compose up firebase-emulator
 *   2. Set FIRESTORE_EMULATOR_HOST, FIREBASE_AUTH_EMULATOR_HOST env vars
 * 
 * Run with: npm run test:integration
 */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  testMatch: ['**/tests/**/*.integration.spec.ts'],
  verbose: true,
  forceExit: true,
  clearMocks: true,
  resetMocks: true,
  restoreMocks: true,
  // Integration tests may take longer due to emulator round-trips
  testTimeout: 30000,
  // No parallelism for integration tests to avoid race conditions on shared emulator state
  maxWorkers: 1,
  globalSetup: '<rootDir>/tests/integration/setup.ts',
  globalTeardown: '<rootDir>/tests/integration/teardown.ts',
};
