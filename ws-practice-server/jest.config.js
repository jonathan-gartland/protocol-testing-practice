/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  maxWorkers: 1,       // run test files serially — all suites share a single local WS server
  forceExit: true,     // don't hang if a flaky test leaves an open socket
};
