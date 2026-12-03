import { CookingAgent, intent } from '/realtime/agent.mjs';
import { SpeechInput, SpeechOutput, voiceModel } from '/realtime/speech.mjs';

const sleep = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, ms)));
const now = () => performance.now();
const rate = 16000;
const blockSize = 320;
const tailMs = 700;
const languageTokens = text => text.toLowerCase().replace(/[’]/g, "'").match(/[a-z0-9']+/g) || [];
const status = document.getElementById('status');
const result = document.getElementById('result');

export function distance(reference, received) {
  const a = languageTokens(reference);
  const b = languageTokens(received);
  let row = [0, ...b.map((_, i) => i + 1)];
  for (const [i, word] of a.entries()) {
    const next = [i + 1];
    for (const [j, hypothesis] of b.entries()) next.push(Math.min(next[j] + 1, row[j + 1] + 1, row[j] + Number(word !== hypothesis)));
    row = next;
  }
  return { words: a.length, edits: row[b.length] };
}

async function load(context, set) {
  const entries = await fetch('./audio/manifest.json').then(response => response.json());
  const chosen = entries.filter(row => set === 'all' || (set === 'minds') === (row.source === 'MINDS-14'));
  return Promise.all(chosen.map(async row => {
    const bytes = await fetch('./audio/' + row.file).then(response => response.arrayBuffer());
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    if (hash !== row.sha256) throw Error('Invalid audio hash ' + row.file);
    const decoded = await context.decodeAudioData(bytes);
    const pcm = Float32Array.from(decoded.getChannelData(0));
    return { ...row, pcm };
  }));
}

function rms(samples) {
  return Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
}

function mix(signal, noise, snrDb) {
  const factor = rms(signal) / Math.max(0.0001, rms(noise)) / Math.pow(10, snrDb / 20);
  return Float32Array.from(signal, (sample, i) => Math.max(-1, Math.min(1, sample + noise[i % noise.length] * factor)));
}

async function stream(model, pcm, paced, onFinal = () => {}, onStart = () => {}) {
  const hypotheses = [];
  let firstFinalAt;
  let starts = 0;
  let errors = 0;
  const reader = new SpeechInput({ model, rate, start: () => { starts++; onStart(); },
    error: () => { errors++; },
    final: (text, data) => {
      if (!text) return;
      if (firstFinalAt === undefined) {
        firstFinalAt = data.endedAt;
        onFinal(text, firstFinalAt);
      }
      hypotheses.push(text);
    } });
  const start = now();
  let acousticAt = null;
  const n = Math.ceil(pcm.length / blockSize);
  for (let i = -5; i < n + tailMs / 20; i++) {
    const block = new Float32Array(blockSize);
    if (i >= 0 && i < n) {
      block.set(pcm.subarray(i * blockSize, (i + 1) * blockSize));
      if (block.some(value => Math.abs(value) > 0.028)) acousticAt = now();
    }
    reader.push(block);
    if (paced) await sleep(start + (i + 6) * 20 - now());
    else while (reader.current && reader.current.sent - reader.current.received > 7) await sleep(2);
  }
  reader.flush();
  const deadline = now() + 5000;
  while (reader.turns.size && now() < deadline) await sleep(4);
  reader.close();
  return { text: hypotheses.join(' '), starts, errors, start, acousticAt, finalAt: firstFinalAt ?? null,
    completeAt: now() };
}

async function batch(model, pcm, paced, onFinal = () => {}) {
  const start = now();
  const acquiredMs = 100 + Math.ceil(pcm.length / blockSize) * 20;
  const input = new Float32Array(Math.round((acquiredMs + tailMs) * rate / 1000));
  input.set(pcm, 1600);
  if (paced) await sleep(acquiredMs + tailMs);
  const asrStart = now();
  const text = await new Promise((resolve, reject) => {
    const rec = new model.KaldiRecognizer(rate);
    const pieces = [];
    let acknowledged = false;
    const timer = setTimeout(() => { rec.remove(); reject(Error('Batch ASR timeout')); }, 5500);
    const collect = value => { if (value) pieces.push(value); };
    rec.on('partialresult', () => { acknowledged = true; });
    rec.on('result', ({ result }) => {
      collect(result.text);
      if (!acknowledged) {
        acknowledged = true;
        return;
      }
      clearTimeout(timer);
      rec.remove();
      resolve(pieces.join(' '));
    });
    rec.acceptWaveformFloat(input, rate);
    rec.retrieveFinalResult();
  });
  const finalAt = now();
  if (text) onFinal(text, finalAt);
  return { text, start, acousticAt: null, finalAt, completeAt: finalAt, batchDecodeMs: finalAt - asrStart,
    starts: null, errors: 0 };
}

function executeKeyword(reference, text, agent, playing) {
  if (reference !== 'stop') agent.execute({ name: 'setTimer', seconds: 10 });
  const command = intent(text);
  const outcome = agent.execute(command);
  const expected = { yes: 'confirm', no: 'decline', stop: 'interrupt' }[reference];
  return { outcome, passed: outcome.ok && command.name === expected && (reference === 'stop' ? playing
    : !agent.pending && (reference === 'yes' ? agent.state.timer?.mode === 'running' : agent.state.timer === null)) };
}

async function trial(model, context, clip, variant, condition, pcm) {
  const isCommand = clip.kind === 'command';
  const paced = isCommand;
  let audible = null;
  let agentMs = null;
  let passed = null;
  let responseTask;
  const tts = {};
  const speaker = new SpeechOutput({ context, piper: true, buffered: variant === 'batch', event: (kind, meta) => {
    if (kind === 'tts.headers') Object.assign(tts, { synthesisMs: meta.synthesisMs, responseHeadersMs: meta.headerMs,
      upstreamHeadersMs: meta.upstreamMs });
    if (kind === 'tts.first_pcm') tts.headersToPcmMs = meta.fromHeadersMs;
    if (kind === 'tts.first_audio') {
      audible = now() + meta.scheduledMs;
      tts.scheduleLeadMs = meta.scheduledMs;
    }
  } });
  const onFinal = text => {
    if (!isCommand || responseTask) return;
    const began = now();
    const agent = new CookingAgent({ recipes });
    const evaluated = executeKeyword(clip.text, text, agent, true);
    passed = evaluated.passed;
    agentMs = now() - began;
    responseTask = speaker.speak(evaluated.outcome.text);
  };
  const flow = variant === 'stream' ? await stream(model, pcm, paced, onFinal) : await batch(model, pcm, paced, onFinal);
  if (responseTask) {
    const deadline = now() + 3200;
    while (audible === null && speaker.turn && now() < deadline) await sleep(5);
    speaker.stop('evaluation cleanup');
    await responseTask;
  }
  return { id: clip.id, locale: clip.locale, source: clip.source, kind: clip.kind || 'general', condition, variant,
    reference: clip.text, prediction: flow.text, ...distance(clip.text, flow.text),
    seconds: pcm.length / rate, starts: flow.starts, asrErrors: flow.errors,
    asrProcessElapsedMs: flow.completeAt - flow.start,
    endToAsrMs: flow.acousticAt !== null && flow.finalAt !== null ? flow.finalAt - flow.acousticAt : null,
    batchDecodeMs: flow.batchDecodeMs ?? null, agentMs, passed: isCommand ? Boolean(passed) : null,
    leadToFirstScheduledMs: audible !== null ? audible - flow.start : null, tts };
}

async function barge(model, context, clip, enabled) {
  let scheduled = false;
  let cancellation = null;
  const speaker = new SpeechOutput({ context, piper: true, event: (name, details) => {
    if (name === 'tts.first_audio') scheduled = true;
    if (name === 'tts.interrupted' && details.reason === 'barge-in') cancellation = now();
  } });
  const speech = speaker.speak('Prepare the ingredients. Set out your tools. Check the remaining steps in the recipe.');
  const timeout = now() + 4000;
  while (!scheduled && speaker.turn && now() < timeout) await sleep(5);
  if (!scheduled) {
    speaker.stop('evaluation cleanup');
    await speech;
    return { id: clip.id, enabled, valid: false, stopped: false, inputToCancellationMs: null };
  }
  const began = now();
  const input = new SpeechInput({ model, rate, start: () => { if (enabled) speaker.stop('barge-in'); } });
  const frames = Math.min(35, Math.ceil(clip.pcm.length / blockSize));
  for (let i = 0; i < frames; i++) {
    const block = new Float32Array(blockSize);
    block.set(clip.pcm.subarray(i * blockSize, (i + 1) * blockSize));
    input.push(block);
    await sleep(began + (i + 1) * 20 - now());
  }
  input.close();
  const stopped = cancellation !== null && !speaker.turn;
  speaker.stop('evaluation cleanup');
  await speech;
  return { id: clip.id, enabled, valid: true, stopped, inputToCancellationMs: stopped ? cancellation - began : null };
}

function times(values) {
  const items = values.filter(Number.isFinite).sort((a, b) => a - b);
  const p = q => items.length ? items[Math.ceil(q * items.length) - 1] : null;
  return { n: items.length, p50: p(.5), p95: p(.95), p99: p(.99) };
}

function summarize(rows) {
  return ['stream', 'batch'].flatMap(variant => ['clean', 'mixed12dB', 'recordedNoise'].map(condition => {
    const samples = rows.filter(row => row.variant === variant && row.condition === condition);
    const words = samples.reduce((n, row) => n + row.words, 0);
    return { variant, condition, n: samples.length, words, edits: samples.reduce((n, row) => n + row.edits, 0),
      commands: samples.filter(row => row.kind === 'command').length, passed: samples.filter(row => row.passed).length,
      starts: samples.filter(row => row.starts > 0).length, seconds: samples.reduce((n, row) => n + row.seconds, 0),
      timings: Object.fromEntries(['endToAsrMs', 'batchDecodeMs', 'agentMs', 'leadToFirstScheduledMs']
        .map(key => [key, times(samples.map(row => row[key]))])),
      tts: Object.fromEntries(['synthesisMs', 'responseHeadersMs', 'upstreamHeadersMs', 'headersToPcmMs', 'scheduleLeadMs']
        .map(key => [key, times(samples.map(row => row.tts[key]))])) };
  }).filter(row => row.n));
}

async function run() {
  const set = new URLSearchParams(location.search).get('set') || 'all';
  const context = new AudioContext({ sampleRate: rate });
  try {
    await context.resume();
    status.textContent = 'Load Vosk and verify public recordings';
    const start = now();
    const model = await voiceModel();
    const modelMs = now() - start;
    const clips = await load(context, set);
    if (!clips.length) throw Error('No inputs for ' + set);
    const noises = clips.filter(row => row.kind === 'noise');
    const rows = [];
    const barges = [];
    let count = 0;
    for (const clip of clips) {
      const conditions = clip.kind === 'command' && noises.length
        ? [['clean', clip.pcm], ['mixed12dB', mix(clip.pcm, noises[count % noises.length].pcm, 12)]]
        : [[clip.kind === 'noise' ? 'recordedNoise' : 'clean', clip.pcm]];
      for (const [condition, pcm] of conditions) {
        for (const variant of count % 2 ? ['batch', 'stream'] : ['stream', 'batch']) {
          status.textContent = clip.id + ' ' + condition + ' ' + variant;
          rows.push(await trial(model, context, clip, variant, condition, pcm));
        }
      }
      count++;
    }
    for (const clip of clips.filter(row => row.text === 'stop' && row.kind === 'command')) {
      status.textContent = 'Barge-in ' + clip.id;
      for (const enabled of [true, false]) barges.push(await barge(model, context, clip, enabled));
    }
    return { modelMs, userAgent: navigator.userAgent, set, samples: clips.map(({ pcm, ...metadata }) => metadata),
      summary: summarize(rows), barges, rows };
  } finally {
    await context.close();
  }
}

document.getElementById('run').addEventListener('click', async event => {
  event.currentTarget.disabled = true;
  result.dataset.state = 'running';
  try {
    result.textContent = JSON.stringify(await run());
    result.dataset.state = 'complete';
    status.textContent = 'Speech evaluation complete';
  } catch (error) {
    result.dataset.state = 'error';
    result.textContent = error.stack;
    status.textContent = 'Speech evaluation failed';
  }
});
