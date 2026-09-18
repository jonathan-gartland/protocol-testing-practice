import { connect, nextMessage, nextMessageJSON, closeWait, TestSocket } from './helpers';
import { ErrorMessage } from '../types/messages';

describe('/binary', () => {
  let ws: TestSocket;

  afterEach(async () => {
    if (ws) await closeWait(ws);
  });

  test('binary frame echoed back as binary with identical bytes', async () => {
    ws = await connect('/binary');
    const payload = Buffer.from([0xde, 0xad, 0xbe, 0xef]);
    ws.send(payload);
    const reply = await nextMessage(ws);
    expect(Buffer.isBuffer(reply)).toBe(true);
    expect(reply).toEqual(payload);
  });

  test('text frame gets {type:error, message:"expected binary frame"}', async () => {
    ws = await connect('/binary');
    ws.send('this is text not binary');
    expect(await nextMessageJSON<ErrorMessage>(ws)).toEqual({
      type: 'error',
      message: 'expected binary frame',
    });
  });

  test('large binary payload echoed intact', async () => {
    ws = await connect('/binary');
    const payload = Buffer.alloc(1024, 0xab);
    ws.send(payload);
    const reply = await nextMessage(ws);
    expect(reply).toEqual(payload);
  });

  test('multiple binary frames echoed in send order', async () => {
    ws = await connect('/binary');
    const frames = [
      Buffer.from([0x01]),
      Buffer.from([0x02, 0x03]),
      Buffer.from([0x04, 0x05, 0x06]),
    ];
    const received = [];
    for (const frame of frames) {
      ws.send(frame);
      received.push(await nextMessage(ws));
    }
    expect(received).toEqual(frames);
  });

  test('text frame error does not close the connection', async () => {
    ws = await connect('/binary');
    ws.send('text frame');
    await nextMessageJSON<ErrorMessage>(ws); // error response

    // connection should still be open — send a binary frame and get it back
    const payload = Buffer.from([0xff]);
    ws.send(payload);
    const reply = await nextMessage(ws);
    expect(reply).toEqual(payload);
  });
});
