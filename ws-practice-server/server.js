const http = require('http');
const { URL } = require('url');
const { WebSocketServer, WebSocket } = require('ws');
const { trace } = require('@opentelemetry/api');
const logger = require('./logger');

const tracer = trace.getTracer('ws-practice-server');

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
  // One span per connection, spanning its whole lifetime — not the usual
  // request-scoped span, but the natural unit of work for a persistent
  // WS connection. Handlers below add events/attributes to it as things
  // happen during the connection.
  const span = tracer.startSpan(`ws ${ws.pathname}`, {
    attributes: {
      'ws.path': ws.pathname,
      'ws.room': ws.searchParams.get('room') || undefined,
    },
  });
  ws.span = span;
  logger.info({ path: ws.pathname }, 'ws connection opened');

  ws.on('close', (code) => {
    span.setAttribute('ws.close_code', code);
    logger.info({ path: ws.pathname, code }, 'ws connection closed');
    span.end();
  });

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
    ws.span.addEvent('echo.message', { bytes: data.length, binary: isBinary, delay_ms: delay });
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

  ws.span.addEvent('broadcast.joined', { room, count: members.size });
  broadcastTo(room, { type: 'system', event: 'user_joined', count: members.size }, ws, true);
  ws.send(JSON.stringify({ type: 'system', event: 'joined', count: members.size }));

  ws.on('message', (data) => {
    ws.span.addEvent('broadcast.message_relayed', { bytes: data.length });
    broadcastTo(room, { type: 'message', payload: data.toString() }, ws, true);
  });

  ws.on('close', () => {
    members.delete(ws);
    ws.span.addEvent('broadcast.left', { room, count: members.size });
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
      ws.span.addEvent('auth.ok');
      logger.info({ path: '/auth' }, 'auth succeeded');
      ws.send(JSON.stringify({ type: 'auth_ok' }));
    } else {
      ws.span.addEvent('auth.failed');
      logger.warn({ path: '/auth' }, 'auth failed: invalid token');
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
      ws.span.addEvent('flaky.malformed_frame');
      ws.send('{not valid json');
    } else if (roll < 0.3) {
      ws.span.addEvent('flaky.abrupt_terminate');
      logger.warn({ path: '/flaky' }, 'terminating connection abruptly');
      clearInterval(interval);
      ws.terminate();
    } else if (roll < 0.45) {
      ws.span.addEvent('flaky.oversized_blob');
      ws.send(JSON.stringify({ type: 'blob', payload: 'x'.repeat(200000) }));
    } else {
      ws.span.addEvent('flaky.tick', { count });
      ws.send(JSON.stringify({ type: 'tick', count }));
    }
  }, 500);

  ws.on('message', (data) => {
    ws.span.addEvent('flaky.ack');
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
      ws.span.addEvent('binary.rejected_text_frame');
      ws.send(JSON.stringify({ type: 'error', message: 'expected binary frame' }));
      return;
    }
    ws.span.addEvent('binary.echoed', { bytes: data.length });
    ws.send(data, { binary: true });
  });
}

server.listen(PORT, HOST, () => {
  logger.info({ host: HOST, port: PORT }, 'ws-practice-server listening');
});
