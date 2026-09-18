import WebSocket from 'ws';
import { connect, nextMessageJSON, nextClose, TestSocket } from './helpers';
import { BroadcastMessage, BroadcastSystemMessage } from '../types/messages';

jest.setTimeout(10000);

function uniqueRoom(): string {
  return `test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

describe('/broadcast', () => {
  const sockets: TestSocket[] = [];

  async function join(room: string): Promise<TestSocket> {
    const ws = await connect(`/broadcast?room=${encodeURIComponent(room)}`);
    sockets.push(ws);
    return ws;
  }

  afterEach(() => {
    // terminate() drops the TCP connection immediately — no waiting for close handshake
    for (const ws of sockets) {
      if (ws.readyState !== WebSocket.CLOSED) ws.terminate();
    }
    sockets.length = 0;
  });

  // --- join events ---

  test('joiner receives {type:system, event:joined, count:1} on first connect', async () => {
    const ws = await join(uniqueRoom());
    expect(await nextMessageJSON<BroadcastMessage>(ws)).toEqual({
      type: 'system',
      event: 'joined',
      count: 1,
    });
  });

  test('existing member receives user_joined when second client connects', async () => {
    const room = uniqueRoom();
    const ws1 = await join(room);
    expect(await nextMessageJSON<BroadcastMessage>(ws1)).toMatchObject({
      event: 'joined',
      count: 1,
    });

    const ws2 = await join(room);
    expect(await nextMessageJSON<BroadcastMessage>(ws1)).toMatchObject({
      type: 'system',
      event: 'user_joined',
      count: 2,
    });
    expect(await nextMessageJSON<BroadcastMessage>(ws2)).toMatchObject({
      type: 'system',
      event: 'joined',
      count: 2,
    });
  });

  // --- message relay ---

  test('message is relayed to other members, not echoed to sender', async () => {
    const room = uniqueRoom();
    const ws1 = await join(room);
    const ws2 = await join(room);

    // drain join events
    await nextMessageJSON<BroadcastMessage>(ws1); // joined
    await nextMessageJSON<BroadcastMessage>(ws1); // user_joined for ws2
    await nextMessageJSON<BroadcastMessage>(ws2); // joined

    ws1.send('ping from ws1');
    expect(await nextMessageJSON<BroadcastMessage>(ws2)).toEqual({
      type: 'message',
      payload: 'ping from ws1',
    });

    // ws1 must NOT receive its own message
    const senderGotOwn = await Promise.race([
      nextMessageJSON<BroadcastMessage>(ws1).then(() => true),
      new Promise(r => setTimeout(() => r(false), 300)),
    ]);
    expect(senderGotOwn).toBe(false);
  });

  test("clients in different rooms do not see each other's messages", async () => {
    const ws1 = await join(uniqueRoom());
    const ws2 = await join(uniqueRoom());
    await nextMessageJSON<BroadcastMessage>(ws1); // joined
    await nextMessageJSON<BroadcastMessage>(ws2); // joined

    ws1.send('room1 only');

    const ws2got = await Promise.race([
      nextMessageJSON<BroadcastMessage>(ws2).then(() => true),
      new Promise(r => setTimeout(() => r(false), 300)),
    ]);
    expect(ws2got).toBe(false);
  });

  // --- leave events and count accuracy ---

  test('remaining members receive user_left with updated count on disconnect', async () => {
    const room = uniqueRoom();
    const ws1 = await join(room);
    const ws2 = await join(room);
    await nextMessageJSON<BroadcastMessage>(ws1); // joined
    await nextMessageJSON<BroadcastMessage>(ws1); // user_joined for ws2
    await nextMessageJSON<BroadcastMessage>(ws2); // joined

    const closed = nextClose(ws2);
    ws2.close(1000);
    await closed;

    expect(await nextMessageJSON<BroadcastMessage>(ws1)).toMatchObject({
      type: 'system',
      event: 'user_left',
      count: 1,
    });
  });

  test('count in system events tracks accurate member count across join/leave', async () => {
    const room = uniqueRoom();

    // Drain each join event before the next client connects so messages stay
    // ordered and we never wait for a message that already fired
    const ws1 = await join(room);
    expect((await nextMessageJSON<BroadcastSystemMessage>(ws1)).count).toBe(1); // joined

    const ws2 = await join(room);
    expect((await nextMessageJSON<BroadcastSystemMessage>(ws1)).count).toBe(2); // user_joined ws2

    const ws3 = await join(room);
    expect((await nextMessageJSON<BroadcastSystemMessage>(ws1)).count).toBe(3); // user_joined ws3

    const closed3 = nextClose(ws3);
    ws3.close(1000);
    await closed3;

    expect(await nextMessageJSON<BroadcastMessage>(ws1)).toMatchObject({
      type: 'system',
      event: 'user_left',
      count: 2,
    });
  });
});
