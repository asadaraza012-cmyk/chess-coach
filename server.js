const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const os = require('os');

const PORT = parseInt(process.env.PORT || '8787', 10);
const STOCKFISH_PATH = fs.existsSync('/usr/games/stockfish') ? '/usr/games/stockfish' : 'stockfish';
const PUBLIC_DIR = path.join(__dirname, 'public');
const THREADS = Math.max(1, Math.min(4, os.cpus().length || 1));

// =========================================================
// PERSISTENT STOCKFISH 16 UCI ENGINE WITH FIFO QUEUE
// =========================================================
class StockfishEngine {
  constructor() {
    this.proc = null;
    this.ready = false;
    this.queue = [];
    this.busy = false;
    this.buffer = '';
    this.lineHandler = null;
    this.engineName = 'Stockfish 16';
    this.start();
  }

  start() {
    this.proc = spawn(STOCKFISH_PATH, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => {
      this.buffer += chunk;
      let idx;
      while ((idx = this.buffer.indexOf('\n')) !== -1) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (line.startsWith('id name ')) {
          this.engineName = line.slice(8).trim();
        }
        if (this.lineHandler) this.lineHandler(line);
      }
    });
    this.proc.stderr.on('data', (d) => {
      console.error('[stockfish stderr]', d.toString().trim());
    });
    this.proc.on('exit', (code) => {
      console.warn('[stockfish exited]', code);
      this.ready = false;
      this.proc = null;
    });

    this.send('uci');
    this.send(`setoption name Threads value ${THREADS}`);
    this.send('setoption name Hash value 192');
    this.send('setoption name Use NNUE value true');
    this.send('isready');
    this.ready = true;
  }

  send(cmd) {
    if (this.proc && this.proc.stdin.writable) {
      this.proc.stdin.write(cmd + '\n');
    }
  }

  enqueue(taskFn) {
    return new Promise((resolve, reject) => {
      this.queue.push({ taskFn, resolve, reject });
      this.drain();
    });
  }

  async drain() {
    if (this.busy || this.queue.length === 0) return;
    this.busy = true;
    const item = this.queue.shift();
    try {
      const res = await item.taskFn();
      item.resolve(res);
    } catch (err) {
      item.reject(err);
    } finally {
      this.busy = false;
      this.drain();
    }
  }

  analyze({ fen, depth = 14, movetime = 0, depthCap = false, multiPv = 1, elo = 0 }) {
    return this.enqueue(() => new Promise((resolve, reject) => {
      if (!this.proc) this.start();
      const sideToMove = (fen.split(' ')[1] || 'w');
      const whiteSign = sideToMove === 'w' ? 1 : -1;
      const pvCount = Math.max(1, Math.min(4, parseInt(multiPv, 10) || 1));

      if (elo && elo >= 1320 && elo <= 3190) {
        this.send('setoption name UCI_LimitStrength value true');
        this.send(`setoption name UCI_Elo value ${Math.round(elo)}`);
      } else {
        this.send('setoption name UCI_LimitStrength value false');
      }
      this.send(`setoption name MultiPV value ${pvCount}`);
      this.send(`position fen ${fen}`);

      const linesMap = new Map();
      let maxDepth = 0;
      let totalNodes = 0;
      let lastNps = 0;
      let settled = false;
      let hasScore = false;

      const timer = setTimeout(() => {
        if (!settled) this.send('stop');
      }, Math.max(4000, (movetime || 3000) + 8000));

      this.lineHandler = (line) => {
        if (line.startsWith('info ') && line.includes(' pv ')) {
          const dMatch = line.match(/\bdepth (\d+)/);
          const mpMatch = line.match(/\bmultipv (\d+)/);
          const nMatch = line.match(/\bnodes (\d+)/);
          const npsMatch = line.match(/\bnps (\d+)/);
          const cpMatch = line.match(/\bscore cp (-?\d+)/);
          const mateMatch = line.match(/\bscore mate (-?\d+)/);
          const pvMatch = line.match(/\bpv (.+)$/);
          if (!pvMatch) return;

          const d = dMatch ? parseInt(dMatch[1], 10) : 0;
          const mp = mpMatch ? parseInt(mpMatch[1], 10) : 1;
          const nodes = nMatch ? parseInt(nMatch[1], 10) : 0;
          const nps = npsMatch ? parseInt(npsMatch[1], 10) : 0;
          if (d >= maxDepth) maxDepth = d;
          if (nodes > totalNodes) totalNodes = nodes;
          if (nps > 0) lastNps = nps;

          let scoreSideCp = 0;
          let mate = null;
          if (mateMatch) {
            mate = parseInt(mateMatch[1], 10);
            scoreSideCp = mate === 0 ? -30000 : (mate > 0 ? (30000 - Math.abs(mate)) : (-30000 + Math.abs(mate)));
            hasScore = true;
          } else if (cpMatch) {
            scoreSideCp = parseInt(cpMatch[1], 10);
            hasScore = true;
          }
          const evalWhite = scoreSideCp * whiteSign;
          const pv = pvMatch[1].trim().split(/\s+/);
          const prev = linesMap.get(mp);
          if (!prev || d >= prev.depth) {
            linesMap.set(mp, { multiPv: mp, depth: d, scoreSideCp, evalWhite, mate, move: pv[0], pv });
          }
        } else if (line.startsWith('bestmove ')) {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          this.lineHandler = null;
          const bm = line.split(/\s+/)[1];
          const bestMove = (bm && bm !== '(none)') ? bm : null;
          const lines = [...linesMap.values()].sort((a, b) => a.multiPv - b.multiPv);
          const top = lines[0] || { evalWhite: 0, mate: null, pv: bestMove ? [bestMove] : [], depth: maxDepth };
          resolve({
            engine: this.engineName,
            bestMove,
            evalWhite: top.evalWhite,
            mate: top.mate,
            depth: top.depth || maxDepth,
            nodes: totalNodes,
            nps: lastNps,
            pv: top.pv || [],
            lines,
            noScore: !hasScore
          });
        }
      };

      const safeDepth = Math.max(1, Math.min(22, Math.round(depth)));
      const safeTime = Math.min(12000, Math.round(movetime || 0));
      if (depthCap && safeTime > 0) {
        this.send(`go depth ${safeDepth} movetime ${safeTime}`);
      } else if (safeTime > 0) {
        this.send(`go movetime ${safeTime}`);
      } else {
        this.send(`go depth ${safeDepth}`);
      }
    }));
  }
}

const engine = new StockfishEngine();

// =========================================================
// HTTP HELPERS & ROUTES
// =========================================================
function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', chunk => {
      data += chunk;
      if (data.length > 2e6) { reject(new Error('Payload too large')); req.destroy(); }
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch (e) { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

async function proxyFetchGames(platform, username, limit) {
  const lim = Math.max(1, Math.min(50, parseInt(limit, 10) || 20));
  if (!username) throw new Error('Missing username');
  if (platform === 'lichess') {
    const r = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(username)}?max=${lim}&pgnInJson=false&opening=true&clocks=true&evals=false`, {
      headers: { 'Accept': 'application/x-chess-pgn', 'User-Agent': 'ChessCoach-Stockfish16' }
    });
    if (!r.ok) throw new Error(`Lichess API error HTTP ${r.status}`);
    const pgn = await r.text();
    return { platform: 'lichess', username, pgn };
  }
  const u = username.trim().toLowerCase();
  const ar = await fetch(`https://api.chess.com/pub/player/${encodeURIComponent(u)}/games/archives`, {
    headers: { 'User-Agent': 'ChessCoach-Stockfish16' }
  });
  if (!ar.ok) throw new Error(`Chess.com API error HTTP ${ar.status}`);
  const ad = await ar.json();
  const archives = (ad.archives || []).slice().reverse();
  const pgns = [];
  for (const url of archives) {
    if (pgns.length >= lim) break;
    const gr = await fetch(url, { headers: { 'User-Agent': 'ChessCoach-Stockfish16' } });
    if (!gr.ok) continue;
    const gd = await gr.json();
    const list = (gd.games || []).slice().reverse();
    for (const gm of list) {
      if (pgns.length >= lim) break;
      if (gm.pgn) pgns.push(gm.pgn);
    }
  }
  if (pgns.length === 0) throw new Error(`No public games found for ${username}`);
  return { platform: 'chesscom', username, pgns };
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = urlObj.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
    });
    return res.end();
  }

  try {
    if (pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        engine: engine.engineName,
        nnue: true,
        threads: THREADS,
        maxElo: '3500+ (unlimited)'
      });
    }

    if (pathname === '/api/analyze' && req.method === 'POST') {
      const body = await readJsonBody(req);
      if (!body.fen || typeof body.fen !== 'string') {
        return sendJson(res, 400, { error: 'Missing fen' });
      }
      const result = await engine.analyze({
        fen: body.fen,
        depth: body.depth || 12,
        movetime: body.movetime || 0,
        multiPv: body.multiPv || 1,
        elo: body.elo || 0
      });
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/games' && req.method === 'GET') {
      const platform = urlObj.searchParams.get('platform') || 'chesscom';
      const username = urlObj.searchParams.get('username') || '';
      const limit = urlObj.searchParams.get('limit') || '20';
      const data = await proxyFetchGames(platform, username, limit);
      return sendJson(res, 200, data);
    }

    // Static file serving
    const safePath = pathname === '/' ? '/index.html' : pathname;
    const filePath = path.join(PUBLIC_DIR, path.normalize(safePath).replace(/^(\.\.(\/|\\|$))+/, ''));
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      const ext = path.extname(filePath);
      const mime = ext === '.html' ? 'text/html; charset=utf-8'
        : ext === '.js' ? 'application/javascript; charset=utf-8'
        : ext === '.css' ? 'text/css; charset=utf-8'
        : 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime });
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    console.error('[server error]', err);
    sendJson(res, 500, { error: err.message || 'Internal server error' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Chess Coach + ${engine.engineName} (NNUE) listening on http://localhost:${PORT}`);
});
