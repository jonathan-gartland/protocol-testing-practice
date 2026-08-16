import WebSocket, { RawData } from 'ws';

export const BASE = process.env.BASE_WS_URL || 'ws://localhost:8080';

// A ws instance with a per-socket message buffer attached, so messages
// that arrive before a consumer is registered are never lost to
// event-loop races.
export interface TestSocket extends WebSocket {
  nextMsg(): Promise<RawData>;
}

// Connects and attaches the buffer described above.
export function connect(path: string): Promise<TestSocket> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE}${path}`) as TestSocket;

    const buf: RawData[] = [];
    const waiters: Array<[(v: RawData) => void, (e: Error) => void]> = [];

    ws.on('message', (data) => {
      const waiter = waiters.shift();
      if (waiter) waiter[0](data);
      else buf.push(data);
    });

    ws.on('close', (code) => {
      const err = new Error(`socket closed (${code}) before message`);
      let waiter;
      while ((waiter = waiters.shift())) waiter[1](err);
    });

    ws.nextMsg = () =>
      new Promise((res, rej) => {
        if (buf.length) res(buf.shift() as RawData);
        else waiters.push([res, rej]);
      });

    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

export function nextMessage(ws: TestSocket): Promise<RawData> {
  return ws.nextMsg();
}

export function nextMessageStr(ws: TestSocket): Promise<string> {
  return nextMessage(ws).then((d) => d.toString());
}

// Generic so callers can pull in a message-contract type from
// types/messages.ts, e.g. nextMessageJSON<AuthMessage>(ws) — a message
// asserted against a field the type doesn't declare fails to compile.
export function nextMessageJSON<T>(ws: TestSocket): Promise<T> {
  return nextMessageStr(ws).then((s) => JSON.parse(s) as T);
}

export interface CloseInfo {
  code: number;
  reason: string;
}

export function nextClose(ws: WebSocket): Promise<CloseInfo> {
  return new Promise((resolve) => {
    if (ws.readyState === WebSocket.CLOSED) {
      resolve({ code: 1006, reason: '' });
      return;
    }
    ws.once('close', (code, reason) =>
      resolve({
        code,
        reason: Buffer.isBuffer(reason) ? reason.toString() : String(reason || ''),
      })
    );
  });
}

export async function closeWait(ws: WebSocket): Promise<void> {
  if (ws.readyState === WebSocket.CLOSED) return;
  const closed = nextClose(ws);
  ws.close();
  await closed;
}
