import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createApp } from '../server.mjs';

const serve = server => new Promise(resolve => server.listen(0, '127.0.0.1', () =>
  resolve('http://127.0.0.1:' + server.address().port)));
const close = server => new Promise(resolve => {
  server.closeAllConnections();
  server.close(resolve);
});
let attempts = 0;
const endpoint = createServer((request, response) => {
  request.resume();
  request.on('end', () => {
    const index = ++attempts;
    if (index === 1) return request.socket.destroy();
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ message: { content: index === 2 ? [] : 'bowl' } }));
  });
});
let gateway;
try {
  process.env.COOKMATE_VISION_URL = await serve(endpoint);
  gateway = createApp();
  const base = await serve(gateway);
  const events = [];
  for (let i = 0; i < 3; i++) {
    const response = await fetch(base + '/api/vision', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: '/9j/1Q==' }) });
    events.push({ status: response.status, body: await response.json(), trace: Boolean(response.headers.get('x-cookmate-trace-id')) });
  }
  assert.deepEqual(events.map(event => event.status), [502, 502, 200]);
  assert.equal(events[2].body.label, 'bowl');
  assert.ok(events.every(event => event.trace));
  console.log(JSON.stringify({ fixture: 'deliberate loopback HTTP faults and stub responses', events }));
} finally {
  if (gateway) await close(gateway);
  await close(endpoint);
}
