import WebSocket from 'ws';
import { connect, nextMessageJSON, nextClose, TestSocket } from './helpers';
import { AuthMessage } from '../types/messages';

describe('/auth', () => {
  let ws: TestSocket | undefined;

  afterEach(async () => {
    if (ws) {
      ws.terminate();
      ws = undefined;
    }
  });

  // --- connection lifecycle / close codes ---

  test(
    'no auth within 2s → close code 4001',
    async () => {
      ws = await connect('/auth');
      const { code } = await nextClose(ws);
      expect(code).toBe(4001);
    },
    5000
  );

  test('wrong token via message → auth_failed then close 4003', async () => {
    ws = await connect('/auth');
    ws.send(JSON.stringify({ type: 'auth', token: 'wrongtoken' }));
    expect(await nextMessageJSON<AuthMessage>(ws)).toEqual({ type: 'auth_failed' });
    const { code } = await nextClose(ws);
    expect(code).toBe(4003);
  });

  test('wrong token via query param → auth_failed then close 4003', async () => {
    ws = await connect('/auth?token=wrongtoken');
    expect(await nextMessageJSON<AuthMessage>(ws)).toEqual({ type: 'auth_failed' });
    const { code } = await nextClose(ws);
    expect(code).toBe(4003);
  });

  // --- successful auth ---

  test(
    'correct token via query param → auth_ok, no 4001 timer fires',
    async () => {
      ws = await connect('/auth?token=letmein');
      expect(await nextMessageJSON<AuthMessage>(ws)).toEqual({ type: 'auth_ok' });
      // Wait past the 2s timeout window — connection should remain open
      await new Promise((r) => setTimeout(r, 2500));
      expect(ws.readyState).toBe(WebSocket.OPEN);
    },
    7000
  );

  test('correct token via message → auth_ok', async () => {
    ws = await connect('/auth');
    ws.send(JSON.stringify({ type: 'auth', token: 'letmein' }));
    expect(await nextMessageJSON<AuthMessage>(ws)).toEqual({ type: 'auth_ok' });
  });

  // --- post-auth behavior ---

  test('after auth, messages echoed as {type:echo, payload}', async () => {
    ws = await connect('/auth');
    ws.send(JSON.stringify({ type: 'auth', token: 'letmein' }));
    await nextMessageJSON<AuthMessage>(ws); // auth_ok
    ws.send('hello after auth');
    expect(await nextMessageJSON<AuthMessage>(ws)).toEqual({ type: 'echo', payload: 'hello after auth' });
  });

  // --- pre-auth error handling ---

  test('non-auth message before auth → not authenticated error', async () => {
    ws = await connect('/auth');
    ws.send(JSON.stringify({ type: 'echo', payload: 'sneaky' }));
    expect(await nextMessageJSON<AuthMessage>(ws)).toEqual({ type: 'error', message: 'not authenticated' });
  });

  test('invalid JSON before auth → invalid json error', async () => {
    ws = await connect('/auth');
    ws.send('{not valid json');
    expect(await nextMessageJSON<AuthMessage>(ws)).toEqual({
      type: 'error',
      message: 'invalid json before auth',
    });
  });
});
