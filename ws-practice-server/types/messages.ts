// Message contracts for the JSON-envelope endpoints (/broadcast, /auth,
// /flaky), matching what's documented in README.md. /echo and /binary
// don't have an envelope — they pass raw text/binary through unchanged.
//
// These types live only on the test side; server.js stays plain JS and
// isn't type-checked against them. Import these in tests so an assertion
// against the wrong message shape fails to compile, not just at runtime.

// --- /broadcast ----------------------------------------------------------

export type BroadcastSystemEvent = 'joined' | 'user_joined' | 'user_left';

export interface BroadcastSystemMessage {
  type: 'system';
  event: BroadcastSystemEvent;
  count: number;
}

export interface BroadcastChatMessage {
  type: 'message';
  payload: string;
}

export type BroadcastMessage = BroadcastSystemMessage | BroadcastChatMessage;

// --- /auth -----------------------------------------------------------

export interface AuthOkMessage {
  type: 'auth_ok';
}

export interface AuthFailedMessage {
  type: 'auth_failed';
}

export interface AuthEchoMessage {
  type: 'echo';
  payload: string;
}

// Shared with /binary, which reports the same shape for its one error case.
export interface ErrorMessage {
  type: 'error';
  message: string;
}

export type AuthMessage = AuthOkMessage | AuthFailedMessage | ErrorMessage | AuthEchoMessage;

// --- /flaky ------------------------------------------------------------
// Note: /flaky also occasionally sends a deliberately malformed, non-JSON
// frame — that's not representable here, since JSON.parse throwing on it
// is the point of that scenario.

export interface FlakyTickMessage {
  type: 'tick';
  count: number;
}

export interface FlakyBlobMessage {
  type: 'blob';
  payload: string;
}

export interface FlakyAckMessage {
  type: 'ack';
  payload: string;
}

export type FlakyMessage = FlakyTickMessage | FlakyBlobMessage | FlakyAckMessage;
