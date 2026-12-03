import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir, cpus, platform, release } from 'node:os';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { createApp } from '../server.mjs';

const executable = process.env.CHROME_PATH || (process.platform === 'win32'
  ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : 'chromium');
const options = process.argv.slice(2);
function flag(name, fallback) {
  const index = options.indexOf(name);
  return index === -1 ? fallback : options[index + 1];
}
const mode = options.includes('--smoke') ? 'smoke' : 'benchmark';
const report = resolve(flag('--output', 'benchmark-run.json'));
const repeats = flag('--repeats', '3');
const suite = flag('--suite', 'all');
const audioSet = flag('--audio-set', 'all');
const screenshot = flag('--screenshot');
const voiceSmoke = mode === 'smoke' && options.includes('--voice-smoke');
const multimodalSmoke = mode === 'smoke' && options.includes('--multimodal-smoke');
if (voiceSmoke && multimodalSmoke) throw Error('Choose one microphone smoke test per run');
const profile = await mkdtemp(join(tmpdir(), 'cookmate-chromium-'));
const server = createApp();
await new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', resolve);
});
const base = 'http://127.0.0.1:' + server.address().port;
let browser;
let socket;
const browserLog = [];
let closed = false;

async function until(check, timeout = 10000) {
  const deadline = performance.now() + timeout;
  while (performance.now() < deadline) {
    if (closed) throw Error('Chromium exited: ' + browserLog.slice(-4).join(' '));
    const value = await check();
    if (value) return value;
    await wait(150);
  }
  throw Error('Timed out: ' + browserLog.slice(-4).join(' '));
}

async function fakeMicrophoneFile() {
  let input;
  let rate;
  if (multimodalSmoke) {
    const request = await fetch(base + '/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'what do you see' }) });
    if (!request.ok) throw Error('Multimodal smoke needs working local Piper');
    rate = Number(request.headers.get('X-Sample-Rate'));
    input = Buffer.from(await request.arrayBuffer());
  } else {
    const clip = await readFile(new URL('../benchmark/fixtures/piper-next.wav', import.meta.url));
    rate = clip.readUInt32LE(24);
    assert.equal(clip.toString('ascii', 36, 40), 'data');
    input = clip.subarray(44);
  }
  const before = rate * 2 * 7;
  const after = rate * 2 * 2;
  const wave = Buffer.alloc(44 + before + input.length + after);
  wave.write('RIFF', 0, 'ascii');
  wave.write('WAVEfmt ', 8, 'ascii');
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(rate, 24);
  wave.writeUInt32LE(rate * 2, 28);
  wave.writeUInt16LE(2, 32);
  wave.writeUInt16LE(16, 34);
  wave.write('data', 36, 'ascii');
  input.copy(wave, 44 + before);
  wave.writeUInt32LE(wave.length - 8, 4);
  wave.writeUInt32LE(wave.length - 44, 40);
  const path = join(profile, 'microphone.wav');
  await writeFile(path, wave);
  return path;
}

try {
  const mediaArgs = voiceSmoke || multimodalSmoke ? ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    '--use-file-for-fake-audio-capture=' + await fakeMicrophoneFile()] : [];
  browser = spawn(executable, [
    '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-sync',
    '--autoplay-policy=no-user-gesture-required', '--mute-audio', '--window-size=1440,1050',
    ...mediaArgs, 'about:blank'
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  browser.on('error', error => { browserLog.push(error.message); closed = true; });
  browser.on('exit', () => { closed = true; });
  browser.stderr.on('data', chunk => {
    browserLog.push(chunk.toString());
    if (browserLog.length > 15) browserLog.shift();
  });

  const devTools = await until(async () => {
    try { return Number((await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]); }
    catch { return null; }
  }, 15000);
  const targets = await fetch('http://127.0.0.1:' + devTools + '/json/list').then(res => res.json());
  socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let id = 0;
  const pending = new Map();
  const browserErrors = [];
  socket.addEventListener('message', event => {
    const packet = JSON.parse(event.data);
    if (packet.method === 'Runtime.exceptionThrown') browserErrors.push(packet.params.exceptionDetails.text);
    if (packet.id) pending.get(packet.id)?.(packet);
  });
  function send(method, params = {}) {
    const request = ++id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(request); reject(Error('CDP timeout for ' + method)); }, 25000);
      pending.set(request, packet => {
        clearTimeout(timer);
        pending.delete(request);
        if (packet.error) reject(Error(packet.error.message));
        else resolve(packet.result);
      });
      socket.send(JSON.stringify({ id: request, method, params }));
    });
  }
  async function evaluate(expression) {
    const packet = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (packet.exceptionDetails) throw Error(packet.result.description || packet.exceptionDetails.text);
    return packet.result.value;
  }
  await send('Runtime.enable');
  await send('Page.enable');
  const benchmarkUrl = suite === 'speech21' ? '/benchmark/hardening/audio.html?set=' + encodeURIComponent(audioSet)
    : '/benchmark/index.html?repeats=' + repeats + '&suite=' + suite;
  await send('Page.navigate', { url: mode === 'smoke' ? base : base + benchmarkUrl });

  if (mode === 'smoke') {
    await until(() => evaluate("document.getElementById('recipe-heading')?.textContent === 'Prepare the ingredients'"));
    await evaluate("document.getElementById('next').click()");
    assert.match(await evaluate("document.getElementById('recipe-heading').textContent"), /Warm the olive oil/);
    await evaluate("document.getElementById('command').value='set a timer for ten seconds';document.getElementById('command-form').requestSubmit()");
    assert.equal(await evaluate("document.getElementById('confirm-box').hidden"), false);
    await evaluate("document.querySelector('[data-command=confirm]').click();document.querySelector('[data-command=pause]').click()");
    assert.equal(await evaluate("document.getElementById('timer-state').textContent"), 'Timer paused');
    await evaluate("document.getElementById('servings').value='5';document.getElementById('remember').click()");
    await send('Page.reload');
    await until(() => evaluate("document.getElementById('servings')?.value === '5'"));
    assert.equal(await evaluate("document.getElementById('timer-state').textContent"), 'Timer paused');
    assert.equal(await evaluate("document.getElementById('ingredient-summary').textContent"), 'Ingredients for 5 servings');
    assert.match(await evaluate("document.getElementById('ingredients').textContent"), /1,000 g/);
    await evaluate("document.getElementById('command').value='how much garlic';document.getElementById('command-form').requestSubmit()");
    assert.match(await evaluate("document.getElementById('response').textContent"), /7\.5 cloves/);
    assert.match(await evaluate("document.getElementById('response-source').textContent"), /ingredient 3/);
    if (voiceSmoke) {
      await evaluate("document.getElementById('mic').click()");
      await until(() => evaluate("document.getElementById('mic-status')?.textContent === 'Listening'"), 95000);
      await until(() => evaluate("document.getElementById('recipe-heading')?.textContent === 'Sauté the garlic'"), 25000);
      assert.match(await evaluate("document.getElementById('events').textContent"), /tool.next · voice/);
      await evaluate("document.getElementById('mic').click()");
      assert.equal(await evaluate("document.getElementById('mic-status').textContent"), 'Microphone off');
    }
    await evaluate("document.getElementById('sample').click()");
    await until(() => evaluate("document.getElementById('video')?.videoWidth > 0"));
    const visionConfigured = Boolean(process.env.COOKMATE_VISION_URL);
    let voiceVision;
    if (multimodalSmoke) {
      assert.equal(visionConfigured, true);
      await until(() => evaluate("document.getElementById('inspect')?.disabled === false"));
      await evaluate("document.getElementById('voice-output').click(); document.getElementById('mic').click()");
      await until(() => evaluate("document.getElementById('mic-status')?.textContent === 'Listening'"), 95000);
      await until(() => evaluate("document.getElementById('events')?.textContent.includes('tts.first_audio · piper')"), 45000);
      const events = await evaluate("document.getElementById('events').textContent");
      assert.match(events, /tool.inspect · voice/);
      assert.match(events, /vision.observed/);
      voiceVision = await evaluate("document.getElementById('vision-status').textContent");
    }
    if (visionConfigured && !multimodalSmoke) {
      await until(() => evaluate("document.getElementById('inspect')?.disabled === false"));
      await evaluate("document.getElementById('inspect').click()");
      await until(() => evaluate("document.getElementById('events')?.textContent.includes('vision.observed')"), 35000);
    }
    if (screenshot) {
      await evaluate("document.querySelector('.telemetry').open = true");
      const { cssContentSize } = await send('Page.getLayoutMetrics');
      const capture = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: cssContentSize.width, height: cssContentSize.height, scale: 1 } });
      await writeFile(resolve(screenshot), Buffer.from(capture.data, 'base64'));
    }
    if (multimodalSmoke) await evaluate("document.getElementById('mic').click()");
    await evaluate("document.getElementById('sample').click()");
    assert.equal(await evaluate("document.getElementById('video').srcObject === null"), true);
    await send('Page.navigate', { url: base + '/legacy' });
    await until(() => evaluate("document.getElementById('screen')?.textContent.includes('What are we cooking?')"));
    assert.deepEqual(browserErrors, []);
    const smoke = { mode, passed: true, visionConfigured, voiceVision, checks: [
      'studio launch', 'recipe navigation', 'timer confirmation and pause', 'local preference and timer rehydration', 'source-linked lookup with remembered servings',
      ...(voiceSmoke ? ['Chromium microphone replay via AudioWorklet, Vosk, and step tool'] : []),
      ...(multimodalSmoke ? ['Chromium microphone replay to Vosk, live video JPEG, VLM observation and Piper PCM response'] : []),
      'sample video capture', ...(visionConfigured ? ['sample frame inference'] : []), 'sample cleanup', 'original UI launch'
    ] };
    await writeFile(report, JSON.stringify(smoke, null, 2) + '\n');
    console.log(JSON.stringify(smoke));
  } else {
    await until(() => evaluate("document.getElementById('run') && typeof document.getElementById('result')?.dataset.state === 'undefined'"));
    // Let deferred module initialization finish before synthetic click.
    await wait(300);
    await evaluate("document.getElementById('run').click()");
    let last = '';
    await until(async () => {
      const state = await evaluate("({ status: document.getElementById('status').textContent, state: document.getElementById('result').dataset.state })");
      if (state.status !== last) { last = state.status; if (last) console.log(last); }
      return ['complete', 'error'].includes(state.state);
    }, 1_200_000);
    const value = await evaluate("document.getElementById('result').textContent");
    if (await evaluate("document.getElementById('result').dataset.state") !== 'complete') throw Error(value);
    assert.deepEqual(browserErrors, []);
    const data = JSON.parse(value);
    data.host = { platform: platform(), release: release(), processor: cpus()[0]?.model,
      logicalCpus: cpus().length, node: process.version, providerDevice: flag('--device-label', 'unspecified') };
    await writeFile(report, JSON.stringify(data, null, 2) + '\n');
    console.log(JSON.stringify(data.summary, null, 2));
  }
} finally {
  socket?.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  if (browser && !closed) {
    browser.kill();
    await Promise.race([new Promise(resolve => browser.once('exit', resolve)), wait(3000)]);
  }
  await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}
