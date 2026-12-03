import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { randomUUID } from 'node:crypto';
import { modelLabel, VISION_PROMPT } from './realtime/perception.mjs';

const root = fileURLToPath(new URL('./', import.meta.url));
const types = { '.html': 'text/html', '.css': 'text/css', '.mjs': 'text/javascript',
  '.js': 'text/javascript', '.webp': 'image/webp', '.jpg': 'image/jpeg',
  '.wav': 'audio/wav', '.json': 'application/json', '.wasm': 'application/wasm' };
const legacyScripts = new Set(['/index.html', '/app.js', '/actions.js', '/icons.js', '/recipes.js',
  '/voice.js', '/sensors.js', '/style.css']);
const allowedAsset = /^\/(?:assets|realtime|vendor\/(?:hands|vosk)|benchmark)\/[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/;
const photoPattern = /^[A-Za-z0-9+/]+={0,2}$/;
const localHost = new Set(['127.0.0.1', 'localhost', '[::1]', 'host.docker.internal']);

function provider(variable) {
  const value = process.env[variable];
  if (!value) return null;
  const url = new URL(value);
  if (url.protocol !== 'http:' || !localHost.has(url.hostname) ||
      url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error(variable + ' requires a local HTTP origin');
  }
  return url.origin;
}

function reply(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

async function jsonBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new Error('Expected JSON');
  let size = 0;
  const buffers = [];
  for await (const chunk of req) {
    size += chunk.byteLength;
    if (size > 760_000) throw new Error('Request too large');
    buffers.push(chunk);
  }
  return JSON.parse(Buffer.concat(buffers).toString('utf8'));
}

export function createApp() {
  const vision = provider('COOKMATE_VISION_URL');
  const tts = provider('COOKMATE_TTS_URL');
  const model = process.env.COOKMATE_VISION_MODEL || 'smolvlm-256m';
  let visionActive = false;

  async function route(req, res) {
    const url = new URL(req.url, 'http://localhost');
    let pathname = url.pathname;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.method === 'GET' && pathname === '/api/config') {
      return reply(res, 200, { vision: Boolean(vision), model: vision ? model : null, tts: Boolean(tts) });
    }
    if (req.method === 'POST' && ['/api/vision', '/api/tts'].includes(pathname)) {
      const incomingId = req.headers['x-cookmate-trace-id'];
      const traceId = typeof incomingId === 'string' && /^[a-f0-9-]{36}$/i.test(incomingId) ? incomingId : randomUUID();
      const began = performance.now();
      res.setHeader('X-CookMate-Trace-ID', traceId);
      if (process.env.COOKMATE_LOG === 'json') {
        res.once('close', () => console.log(JSON.stringify({ event: 'gateway.request', traceId,
          endpoint: pathname, status: res.headersSent ? res.statusCode : null,
          complete: res.writableFinished, durationMs: performance.now() - began })));
      }
      const origin = req.headers.origin;
      if (origin && origin !== 'http://' + req.headers.host && origin !== 'https://' + req.headers.host) {
        return reply(res, 403, { error: 'origin' });
      }
      const isVision = pathname === '/api/vision';
      if (isVision ? !vision : !tts) return reply(res, 503, { error: 'provider not configured' });
      let body;
      try { body = await jsonBody(req); }
      catch { return reply(res, 400, { error: 'invalid request' }); }

      const controller = new AbortController();
      res.once('close', () => controller.abort());
      const timeout = AbortSignal.timeout(isVision ? 30_000 : 15_000);
      const signal = AbortSignal.any([controller.signal, timeout]);
      if (isVision) {
        if (typeof body?.image !== 'string' || !photoPattern.test(body.image) || !body.image.startsWith('/9j/')) {
          return reply(res, 400, { error: 'expected JPEG frame' });
        }
        if (visionActive) return reply(res, 429, { error: 'vision busy' });
        visionActive = true;
        try {
          const response = await fetch(vision + '/api/chat', {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CookMate-Trace-ID': traceId }, signal, redirect: 'error',
            body: JSON.stringify({ model, messages: [{ role: 'user', content: VISION_PROMPT, images: [body.image] }],
              stream: false, options: { temperature: 0, num_ctx: 2048, num_predict: 16 } })
          });
          if (!response.ok) throw new Error('vision provider error');
          const result = await response.json();
          const label = modelLabel(result.message?.content);
          const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
          return reply(res, 200, {
            label, model,
            score: Number.isFinite(result.sequence_score) && result.sequence_score >= 0 && result.sequence_score <= 1 ? result.sequence_score : null,
            tokens: { input: count(result.prompt_eval_count), output: count(result.eval_count) }
          });
        } catch {
          if (!res.destroyed) return reply(res, 502, { error: 'vision unavailable' });
        } finally {
          visionActive = false;
        }
        return;
      }
      if (typeof body?.text !== 'string' || !body.text.trim() || body.text.length > 450) {
        return reply(res, 400, { error: 'invalid text' });
      }
      try {
        const upstreamStarted = performance.now();
        const response = await fetch(tts + '/tts', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CookMate-Trace-ID': traceId }, signal, redirect: 'error',
          body: JSON.stringify({ text: body.text })
        });
        const rate = Number(response.headers.get('x-sample-rate'));
        if (!response.ok || !response.body || !Number.isInteger(rate) || rate < 8000 || rate > 48000) {
          throw new Error('TTS provider error');
        }
        const providerMs = response.headers.get('x-cookmate-synthesis-ms');
        if (providerMs !== null && Number.isFinite(Number(providerMs))) res.setHeader('X-CookMate-Synthesis-Ms', providerMs);
        res.setHeader('X-CookMate-Upstream-Headers-Ms', (performance.now() - upstreamStarted).toFixed(3));
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'X-Sample-Rate': rate, 'Cache-Control': 'no-store' });
        res.flushHeaders();
        await pipeline(Readable.fromWeb(response.body), res, { signal });
      } catch {
        if (!res.headersSent && !res.destroyed) return reply(res, 502, { error: 'tts unavailable' });
        if (!res.destroyed) res.destroy();
      }
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return reply(res, 405, { error: 'method' });
    if (pathname === '/' || pathname === '/studio/') pathname = '/realtime/index.html';
    if (pathname === '/legacy') pathname = '/index.html';
    if (!(legacyScripts.has(pathname) || allowedAsset.test(pathname)) ||
        pathname.split('/').some(part => part === '.' || part === '..' || part.startsWith('.'))) {
      return reply(res, 404, { error: 'not found' });
    }
    const file = resolve(root, '.' + pathname);
    const details = await stat(file).catch(() => null);
    if (!details?.isFile()) return reply(res, 404, { error: 'not found' });
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream',
      'Content-Length': details.size, 'Cache-Control': 'no-cache' });
    if (req.method === 'HEAD') return res.end();
    await pipeline(createReadStream(file), res);
  }

  return createServer((req, res) => route(req, res).catch(() => {
    if (!res.headersSent && !res.destroyed) reply(res, 500, { error: 'internal error' });
  }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createApp();
  server.listen(Number(process.env.PORT || 8080), process.env.HOST || '127.0.0.1',
    () => console.log('CookMate listening at http://localhost:' + server.address().port));
}
