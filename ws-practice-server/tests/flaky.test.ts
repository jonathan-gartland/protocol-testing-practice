import WebSocket from 'ws';
import { connect, nextClose, TestSocket } from './helpers';
import { FlakyMessage, FlakyAckMessage } from '../types/messages';

jest.setTimeout(15000);

describe('/flaky', () => {
  let ws: TestSocket | undefined;

  afterEach(() => {
    if (ws && ws.readyState !== WebSocket.CLOSED) ws.terminate();
    ws = undefined;
  });

  test('client survives malformed JSON frames without error events', async () => {
    // Run several connections to accumulate ticks; /flaky may terminate on the first tick
    // before any messages arrive — that's fine, just reconnect.
    let totalErrors = 0;
    let totalMsgs = 0;
    const deadline = Date.now() + 8000;

    while (Date.now() < deadline && totalMsgs < 3) {
      const socket = await connect('/flaky');
      const errors: Error[] = [];
      socket.on('error', (e) => errors.push(e));

      const msgs: string[] = [];
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(resolve, 2000);
        socket.on('message', (d) => msgs.push(d.toString()));
        socket.on('close', () => {
          clearTimeout(timeout);
          resolve();
        });
      });

      totalErrors += errors.length;
      totalMsgs += msgs.length;
      // Parsing errors in msgs are expected (malformed frames) — the client must not throw
    }

    expect(totalErrors).toBe(0);
    expect(totalMsgs).toBeGreaterThan(0); // confirms we actually received data
  });

  test(
    'server abrupt terminate() arrives as close event, not a hang',
    async () => {
      // ws.terminate() server-side drops the TCP socket; client receives close code 1006
      const ATTEMPT_TIMEOUT_MS = 3000; // ~6 ticks, P(terminate) per attempt ≈ 0.62
      const MAX_ATTEMPTS = 10;

      for (let i = 0; i < MAX_ATTEMPTS; i++) {
        const socket = await connect('/flaky');
        const result = await Promise.race([
          nextClose(socket).then((info) => ({ ...info, timedOut: false })),
          new Promise<{ timedOut: true }>((r) => setTimeout(() => r({ timedOut: true }), ATTEMPT_TIMEOUT_MS)),
        ]);

        if (result.timedOut) {
          socket.terminate();
          continue;
        }

        if ('code' in result && result.code === 1006) {
          // Confirmed: abrupt server-side drop surfaced as a close event, not a hang
          return;
        }
      }

      throw new Error('Server abrupt terminate not observed in max attempts');
    },
    35000
  );

  test('sent message is acknowledged with {type:ack, payload}', async () => {
    ws = await connect('/flaky');

    const ack = await new Promise<FlakyAckMessage>((resolve, reject) => {
      ws!.on('message', (data) => {
        try {
          const msg = JSON.parse(data.toString()) as FlakyMessage;
          if (msg.type === 'ack') resolve(msg);
        } catch {
          /* ignore malformed frames that arrive before the ack */
        }
      });
      ws!.on('close', () => reject(new Error('socket closed before ack')));
      ws!.send('test-payload');
    });

    expect(ack).toEqual({ type: 'ack', payload: 'test-payload' });
  });

  test('observes tick, malformed, and blob event types within observation window', async () => {
    const observed = new Set<string>();
    const deadline = Date.now() + 12000;

    while (observed.size < 3 && Date.now() < deadline) {
      const socket = await connect('/flaky');
      await new Promise<void>((resolve) => {
        socket.on('message', (data) => {
          const raw = data.toString();
          try {
            const msg = JSON.parse(raw) as FlakyMessage;
            if (msg.type === 'tick') observed.add('tick');
            if (msg.type === 'blob') observed.add('blob');
          } catch {
            observed.add('malformed');
          }
        });
        socket.on('close', resolve);
        setTimeout(() => {
          socket.terminate();
          resolve();
        }, 3000);
      });
    }

    expect(observed).toContain('tick');
    expect(observed).toContain('malformed');
    expect(observed).toContain('blob');
  });
});
