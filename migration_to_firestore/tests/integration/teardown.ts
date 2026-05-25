/**
 * Integration Test Global Teardown
 * Runs once after all integration tests.
 */
module.exports = async function globalTeardown() {
  console.log('\n🧹 [Integration Teardown] Integration test suite finished.\n');
};
