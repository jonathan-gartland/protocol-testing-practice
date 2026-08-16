const http = require('http');
const { URL } = require('url');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = process.env.PORT || 8080;
// Bind to localhost only when running behind a reverse proxy (Caddy/nginx).
const HOST = process.env.HOST || '0.0.0.0';
const AUTH_TOKEN = 'letmein';
const AUTH_TIMEOUT_MS = 2000;

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end(
    'ws-practice-server: connect to /echo, /broadcast, /auth, /flaky, or /binary\n'
  );
});

const wss = new WebSocketServer({ noServer: true });
const rooms = new Map(); // room name -> Set<WebSocket>

server.on('upgrade', (req, socket, head) => {
  const { pathname, searchParams } = new URL(req.url, `http://${req.headers.host}`);
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.pathname = pathname;
    ws.searchParams = searchParams;
    wss.emit('connection', ws, req);
  });
});

wss.on('connection', (ws) => {
  switch (ws.pathname) {
    case '/echo':
      return handleEcho(ws);
    case '/broadcast':
      return handleBroadcast(ws);
    case '/auth':
      return handleAuth(ws);
    case '/flaky':
      return handleFlaky(ws);
    case '/binary':
      return handleBinary(ws);
    default:
      ws.close(4004, 'unknown path');
  }
});

// --- /echo -------------------------------------------------------------
// Echoes back whatever is sent, preserving text/binary framing.
// Optional ?delay=<ms> query param to simulate latency.
function handleEcho(ws) {
  const delay = Number(ws.searchParams.get('delay')) || 0;
  ws.on('message', (data, isBinary) => {
    setTimeout(() => {
      if (ws.readyState === WebSocket.OPEN) ws.send(data, { binary: isBinary });
    }, delay);
  });
}

// --- /broadcast ----------------------------------------------------------
// Joins a room (?room=name, default "default"). Every text message sent by
// a client is relayed to the other members of the room, wrapped as
// {type:"message", payload}. Join/leave emit {type:"system", event, count}.
function handleBroadcast(ws) {
  const room = ws.searchParams.get('room') || 'default';
  if (!rooms.has(room)) rooms.set(room, new Set());
  const members = rooms.get(room);
  members.add(ws);

  broadcastTo(room, { type: 'system', event: 'user_joined', count: members.size }, ws, true);
  ws.send(JSON.stringify({ type: 'system', event: 'joined', count: members.size }));

  ws.on('message', (data) => {
    broadcastTo(room, { type: 'message', payload: data.toString() }, ws, true);
  });

  ws.on('close', () => {
    members.delete(ws);
    if (members.size === 0) rooms.delete(room);
    else broadcastTo(room, { type: 'system', event: 'user_left', count: members.size }, ws, false);
  });
}

function broadcastTo(room, messageObj, sender, excludeSender) {
  const members = rooms.get(room);
  if (!members) return;
  const payload = JSON.stringify(messageObj);
  for (const client of members) {
    if (excludeSender && client === sender) continue;
    if (client.readyState === WebSocket.OPEN) client.send(payload);
  }
}

// --- /auth -----------------------------------------------------------
// Requires authentication before any other message is served.
// Auth via ?token=... on connect, OR a first message {type:"auth", token}.
// Success: {type:"auth_ok"}. Failure: {type:"auth_failed"} then close(4003).
// No auth within AUTH_TIMEOUT_MS: close(4001).
// Once authed, every message is echoed as {type:"echo", payload}.
function handleAuth(ws) {
  let authed = false;
  const timer = setTimeout(() => {
    if (!authed) ws.close(4001, 'auth timeout');
  }, AUTH_TIMEOUT_MS);

  const queryToken = ws.searchParams.get('token');
  if (queryToken) tryAuth(queryToken);

  ws.on('message', (data) => {
    if (authed) {
      ws.send(JSON.stringify({ type: 'echo', payload: data.toString() }));
      return;
    }
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      ws.send(JSON.stringify({ type: 'error', message: 'invalid json before auth' }));
      return;
    }
    if (msg.type === 'auth') tryAuth(msg.token);
    else ws.send(JSON.stringify({ type: 'error', message: 'not authenticated' }));
  });

  function tryAuth(token) {
    if (authed) return;
    if (token === AUTH_TOKEN) {
      authed = true;
      clearTimeout(timer);
      ws.send(JSON.stringify({ type: 'auth_ok' }));
    } else {
      ws.send(JSON.stringify({ type: 'auth_failed' }));
      ws.close(4003, 'invalid token');
    }
  }
}

// --- /flaky ------------------------------------------------------------
// Every 500ms sends one of: a normal {type:"tick", count} message, a
// malformed (non-JSON) frame, an oversized payload, or terminates the
// connection abruptly with no close handshake. Any client message is
// acknowledged with {type:"ack", payload}. Use this to practice resilience
// / error-handling / reconnect tests.
function handleFlaky(ws) {
  let count = 0;
  const interval = setInterval(() => {
    count += 1;
    const roll = Math.random();
    if (roll < 0.15) {
      ws.send('{not valid json');
    } else if (roll < 0.3) {
      clearInterval(interval);
      ws.terminate();
    } else if (roll < 0.45) {
      ws.send(JSON.stringify({ type: 'blob', payload: 'x'.repeat(200000) }));
    } else {
      ws.send(JSON.stringify({ type: 'tick', count }));
    }
  }, 500);

  ws.on('message', (data) => {
    ws.send(JSON.stringify({ type: 'ack', payload: data.toString() }));
  });

  ws.on('close', () => clearInterval(interval));
}

// --- /binary ----------------------------------------------------------
// Echoes binary frames back as binary. Sending a text frame gets a JSON
// error message instead, to test frame-type handling.
function handleBinary(ws) {
  ws.on('message', (data, isBinary) => {
    if (!isBinary) {
      ws.send(JSON.stringify({ type: 'error', message: 'expected binary frame' }));
      return;
    }
    ws.send(data, { binary: true });
  });
}

server.listen(PORT, HOST, () => {
  console.log(`ws-practice-server listening on ws://${HOST}:${PORT}`);
});
