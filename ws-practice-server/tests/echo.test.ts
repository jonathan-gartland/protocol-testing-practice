import { connect, nextMessage, nextMessageStr, nextClose, closeWait, TestSocket } from './helpers';

describe('/echo', () => {
  let ws: TestSocket;

  afterEach(async () => {
    if (ws) await closeWait(ws);
  });

  test('open and normal close complete cleanly (code 1000)', async () => {
    ws = await connect('/echo');
    const closed = nextClose(ws);
    ws.close(1000); // explicit code so server echoes 1000 back
    const { code } = await closed;
    expect(code).toBe(1000);
  });

  test('echoes text message back unchanged', async () => {
    ws = await connect('/echo');
    ws.send('hello world');
    expect(await nextMessageStr(ws)).toBe('hello world');
  });

  test('echoes binary frame back as binary with identical bytes', async () => {
    ws = await connect('/echo');
    const payload = Buffer.from([0xde, 0xad, 0xbe, 0xef]);
    ws.send(payload);
    const reply = await nextMessage(ws);
    expect(Buffer.isBuffer(reply)).toBe(true);
    expect(reply).toEqual(payload);
  });

  test('echoes multiple messages in send order', async () => {
    ws = await connect('/echo');
    const messages = ['first', 'second', 'third'];
    const received: string[] = [];
    for (const m of messages) {
      ws.send(m);
      received.push(await nextMessageStr(ws));
    }
    expect(received).toEqual(messages);
  });

  test('?delay=500 echoes after at least 450ms', async () => {
    ws = await connect('/echo?delay=500');
    const start = Date.now();
    ws.send('late reply');
    await nextMessageStr(ws);
    expect(Date.now() - start).toBeGreaterThanOrEqual(450);
  });
});
