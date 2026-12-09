#!/usr/bin/env node
// Rare Material Replay Console — zero-dependency HTTP server.
// Serves the static console from web/ and the replay/verification/benchmark API.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, normalize, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import os from 'node:os';

import { TAPE_REFERENCE, TAPES, getTape } from './src/tape-store.js';
import { verifyAll } from './src/verify.js';
import { replayTape, reconcileTape } from './src/replay.js';
import {
  inventory,
  getTapeReplay,
  queryMaterials,
  materialDetail,
  runCustomReplay,
  runBenchmark,
  getLatestBenchmark,
} from './src/service.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = resolve(__dirname, 'web');
const PORT = Number(process.env.PORT ?? 8787);
const HOST = process.env.HOST ?? '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendError(res, status, message) {
  sendJson(res, status, { error: message });
}

async function readBody(req) {
  return new Promise((resolvePromise, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1_000_000) {
        reject(new Error('request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!data) return resolvePromise({});
      try {
        resolvePromise(JSON.parse(data));
      } catch (err) {
        reject(new Error('invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

async function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/') rel = '/index.html';
  const filePath = normalize(join(WEB_ROOT, rel));
  if (!filePath.startsWith(WEB_ROOT + '/') && filePath !== WEB_ROOT) {
    sendError(res, 403, 'forbidden');
    return;
  }
  try {
    const content = await readFile(filePath);
    const type = MIME[extname(filePath).toLowerCase()] ?? 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': content.length,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': extname(filePath) === '.html' ? 'no-cache' : 'public, max-age=300',
    });
    res.end(content);
  } catch {
    // SPA-ish fallback: unknown non-asset paths return the console shell.
    if (!extname(pathname)) {
      const index = await readFile(join(WEB_ROOT, 'index.html'));
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Content-Length': index.length });
      res.end(index);
      return;
    }
    sendError(res, 404, 'not found');
  }
}

function stripCounts(report) {
  if (!report) return report;
  const { counts, ...safe } = report;
  return safe;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);
  const { pathname } = url;
  const query = url.searchParams;

  try {
    if (pathname === '/api/health' && req.method === 'GET') {
      sendJson(res, 200, {
        ok: true,
        service: 'rare-material-replay-console',
        time: new Date().toISOString(),
        hostCpus: os.cpus().length,
        benchmarkWarmed: Boolean(getLatestBenchmark()),
      });
      return;
    }

    if (pathname === '/api/meta' && req.method === 'GET') {
      sendJson(res, 200, {
        catalog: TAPE_REFERENCE.catalog,
        invariants: TAPE_REFERENCE.invariants,
        hostCpus: os.cpus().length,
        tapeCount: TAPES.length,
        tapes: TAPES.map((t) => ({
          id: t.id,
          name: t.name,
          description: t.description,
          rounds: t.rounds,
          seed: t.seed,
          referenceHitCount: t.referenceHitCount,
        })),
        latestBenchmark: getLatestBenchmark()
          ? {
              rounds: getLatestBenchmark().rounds,
              cores: getLatestBenchmark().cores,
              wallMs: getLatestBenchmark().wallMs,
              passed: getLatestBenchmark().passed,
              fluorescentHits: getLatestBenchmark().fluorescentHits,
            }
          : null,
      });
      return;
    }

    if (pathname === '/api/tapes' && req.method === 'GET') {
      sendJson(res, 200, { catalog: TAPE_REFERENCE.catalog, tapes: TAPES });
      return;
    }

    if (pathname === '/api/verify' && req.method === 'GET') {
      const report = verifyAll();
      const { allCounts, ...safe } = report;
      sendJson(res, 200, safe);
      return;
    }

    let tapeMatch = pathname.match(/^\/api\/tape\/([^/]+)$/);
    if (tapeMatch && req.method === 'GET') {
      const tape = getTape(tapeMatch[1]);
      if (!tape) return sendError(res, 404, `unknown tape: ${tapeMatch[1]}`);
      const replay = getTapeReplay(tape.id);
      const reconciliation = reconcileTape(tape, replay, inventory.catalog);
      sendJson(res, 200, {
        tape,
        replay: {
          rounds: replay.rounds,
          elapsedMs: replay.elapsedMs,
          hitCount: replay.hits.length,
          hits: replay.hits,
        },
        reconciliation,
      });
      return;
    }

    if (pathname === '/api/replay-custom' && req.method === 'POST') {
      const body = await readBody(req);
      const entry = runCustomReplay({ seed: body.seed ?? Math.floor(Math.random() * 0xffffffff), rounds: body.rounds ?? 5000 });
      sendJson(res, 200, {
        source: entry.key,
        seed: entry.seed,
        rounds: entry.rounds,
        elapsedMs: entry.replay.elapsedMs,
        hits: entry.replay.hits,
        hitCount: entry.replay.hits.length,
      });
      return;
    }

    if (pathname === '/api/benchmark/latest' && req.method === 'GET') {
      const latest = getLatestBenchmark();
      if (!latest) return sendJson(res, 200, { available: false });
      sendJson(res, 200, { available: true, ...stripCounts(latest) });
      return;
    }

    if (pathname === '/api/benchmark' && req.method === 'POST') {
      const body = await readBody(req);
      const report = await runBenchmark({
        rounds: body.rounds ?? 8_000_000,
        cores: body.cores ?? 4,
      });
      sendJson(res, 200, stripCounts(report));
      return;
    }

    if (pathname === '/api/materials' && req.method === 'GET') {
      const result = queryMaterials({
        source: query.get('source') ?? 'all-tapes',
        q: query.get('q') ?? '',
        elig: query.get('elig') ?? 'all',
        hit: query.get('hit') ?? 'all',
        hitMin: query.get('hitMin') ?? 0,
        page: query.get('page') ?? 1,
        pageSize: query.get('pageSize') ?? 20,
      });
      sendJson(res, 200, result);
      return;
    }

    let materialMatch = pathname.match(/^\/api\/material\/([^/]+)$/);
    if (materialMatch && req.method === 'GET') {
      const detail = materialDetail(decodeURIComponent(materialMatch[1]));
      if (!detail) return sendError(res, 404, 'material not found');
      sendJson(res, 200, detail);
      return;
    }

    if (pathname.startsWith('/api/')) {
      return sendError(res, 404, `no such API route: ${pathname}`);
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendError(res, 405, 'method not allowed');
    }
    await serveStatic(req, res, pathname);
  } catch (err) {
    const status = err.statusCode ?? 500;
    if (status === 500) console.error('[server error]', err);
    sendError(res, status, err.message || 'internal error');
  }
});

server.listen(PORT, HOST, () => {
  console.log('════════ 稀有材质抽查回放台 ════════');
  console.log(`Console : http://127.0.0.1:${PORT}/`);
  console.log(`Bind    : ${HOST}:${PORT}  (Node ${process.version}, ${os.cpus().length} logical cores)`);
  console.log('API     : /api/meta · /api/tapes · /api/verify · /api/tape/:id · /api/materials · /api/benchmark');
  // Warm the canonical 8M/4-core result in the background so the registry source is ready.
  runBenchmark({ rounds: 8_000_000, cores: 4 })
    .then((r) => console.log(`Warm benchmark: ${r.rounds.toLocaleString('en-US')} rounds / ${r.cores} cores in ${r.wallMs} ms -> ${r.fluorescentHits} fluorescent hits (pass=${r.passed})`))
    .catch((err) => console.error('Warm benchmark failed:', err));
});

process.on('SIGINT', () => server.close(() => process.exit(0)));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
