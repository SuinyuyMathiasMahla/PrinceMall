'use strict';
// Dispatcher for every /api/* request. Route handlers live in lib/routes/.

const auth = require('./auth');
const { db, read, transaction } = require('./store');
const { HttpError, sendJson, readBody, routes, errorLog, stats } = require('./http');

require('./routes/public');
require('./routes/buyer');
require('./routes/vendor');
require('./routes/admin');
require('./routes/admin-ops');

const BODY_LIMIT = 3 * 1024 * 1024; // the largest limit any route allows (image upload)

function resolveUser(session) {
  if (!session || !session.userId) return null;
  const user = db.users.find((u) => u.id === session.userId);
  return user && user.status !== 'suspended' ? user : null;
}

function findRoute(method, pathname) {
  let pathMatched = false;
  for (const route of routes) {
    const match = route.re.exec(pathname);
    if (!match) continue;
    pathMatched = true;
    if (route.method === method) return { route, match };
  }
  throw pathMatched ? new HttpError(405, 'Method not allowed') : new HttpError(404, 'Not found');
}

// Holds a handler's response back until the data has been saved.
function heldResponse() {
  const headers = new Map();
  let head = null;
  let body;
  return {
    get headersSent() { return head !== null; },
    setHeader(name, value) { headers.set(name, value); },
    writeHead(status, extra) { head = [status, extra]; },
    end(chunk) { body = chunk; },
    sendTo(res) {
      for (const [name, value] of headers) res.setHeader(name, value);
      res.writeHead(...head);
      res.end(body);
    },
  };
}

// Runs one handler against the loaded data. Expected errors (HttpError) become the
// response; anything else is thrown so that nothing gets saved.
async function runHandler(req, url, { route, match }) {
  const res = heldResponse();
  try {
    const session = auth.getSession(req);
    const ctx = { req, res, url, session, user: resolveUser(session), params: {} };
    route.names.forEach((name, i) => {
      try { ctx.params[name] = decodeURIComponent(match[i + 1]); } catch { throw new HttpError(400, 'Bad request'); }
    });
    await route.handler(ctx);
    return { res, ok: true };
  } catch (err) {
    if (!(err instanceof HttpError)) throw err;
    sendJson(res, err.status, { error: err.message });
    return { res, ok: false };
  }
}

async function handleApi(req, res, url) {
  stats.requests += 1;
  try {
    const found = findRoute(req.method, url.pathname);
    let result;
    let mustWrite = req.method !== 'GET';
    if (mustWrite) {
      req.rawBody = await readBody(req, BODY_LIMIT);
    } else {
      // A few GET requests also save something (view counts, read markers, expired sessions).
      // Those are thrown away here and run again below, where writing is safe.
      mustWrite = await read(async () => { result = await runHandler(req, url, found); });
    }
    if (mustWrite) {
      await transaction(async () => {
        result = await runHandler(req, url, found);
        return result.ok;
      });
    }
    // Only reached once everything is saved.
    result.res.sendTo(res);
  } catch (err) {
    if (res.headersSent) return res.end();
    if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message });
    console.error(`${req.method} ${url.pathname} failed:`, err);
    errorLog.push({ at: new Date().toISOString(), route: `${req.method} ${url.pathname}`, message: String(err && err.message).slice(0, 200) });
    if (errorLog.length > 50) errorLog.shift();
    sendJson(res, 500, { error: 'Something went wrong on the server' });
  }
}

module.exports = { handleApi };
