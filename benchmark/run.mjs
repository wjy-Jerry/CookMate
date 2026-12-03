import { CookingAgent, intent } from '/realtime/agent.mjs';
import { classifyFrame, readFrame, VisionLoop } from '/realtime/perception.mjs';
import { SpeechInput, SpeechOutput, voiceModel } from '/realtime/speech.mjs';
import { VoiceGate } from '/realtime/vad.mjs';
import { canvasVideo, imageSource } from '/realtime/video.mjs';

const tasks = [
  { text: 'next step', action: 'next', expected: agent => agent.state.step === 1 },
  { text: 'previous step', action: 'previous', setup: agent => agent.execute({ name: 'next' }),
    expected: agent => agent.state.step === 0 },
  { text: 'set a timer for ten seconds', action: 'setTimer', expected: agent => agent.pending?.seconds === 10 },
  { text: 'confirm', action: 'confirm', setup: agent => agent.execute({ name: 'setTimer', seconds: 10 }),
    expected: agent => agent.state.timer?.mode === 'running' && !agent.pending },
  { text: 'pause the timer', action: 'pause', setup: agent => {
    agent.execute({ name: 'setTimer', seconds: 10 });
    agent.execute({ name: 'confirm' });
  }, expected: agent => agent.state.timer?.mode === 'paused' }
];
const status = document.getElementById('status');
const display = document.getElementById('result');
const save = document.getElementById('save');
const button = document.getElementById('run');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const clock = () => performance.now();
let results;

function words(text) {
  return text.toLowerCase().replace(/[.,?!]/g, '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
}

function edits(reference, prediction) {
  const a = words(reference);
  const b = words(prediction);
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 0; i < a.length; i++) {
    const next = [i + 1];
    for (let j = 0; j < b.length; j++) {
      next[j + 1] = Math.min(next[j] + 1, row[j + 1] + 1, row[j] + Number(a[i] !== b[j]));
    }
    row = next;
  }
  return { edits: row[b.length], words: a.length };
}

function quantile(values, q) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  return sorted.length ? Number(sorted[Math.ceil(q * sorted.length) - 1].toFixed(2)) : null;
}

const count = (rows, key) => rows.filter(row => row[key]).length;
const percent = (a, b) => b ? Number((100 * a / b).toFixed(2)) : null;
const timing = values => ({ n: values.filter(Number.isFinite).length, p50: quantile(values, 0.5), p95: quantile(values, 0.95) });

async function loadClips(context, name) {
  const manifest = await fetch('/benchmark/fixtures/' + name + '.json').then(r => r.json());
  return Promise.all(manifest.map(async row => {
    const source = await fetch('/benchmark/fixtures/' + row.file).then(r => r.arrayBuffer());
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', source)),
      byte => byte.toString(16).padStart(2, '0')).join('');
    if (digest !== row.sha256) throw Error('Fixture checksum mismatch: ' + row.file);
    const audio = await context.decodeAudioData(source);
    return { ...row, pcm: audio.getChannelData(0) };
  }));
}

async function feed(input, pcm, { tail = 720, leading = 100 } = {}) {
  const frameSize = 320;
  const blockCount = Math.ceil(pcm.length / frameSize);
  const start = clock();
  let acousticEnd = null;
  for (let i = -leading / 20; i < blockCount + tail / 20; i++) {
    const block = new Float32Array(frameSize);
    if (i >= 0 && i < blockCount) {
      block.set(pcm.subarray(i * frameSize, (i + 1) * frameSize));
      if (block.some(x => Math.abs(x) > 0.028)) acousticEnd = clock();
    }
    input.push(block);
    const target = start + (i + 1 + leading / 20) * 20;
    await sleep(Math.max(0, target - clock()));
  }
  input.flush();
  for (let i = 0; input.turns.size && i < 330; i++) await sleep(15);
  if (input.turns.size) throw Error('ASR turn did not end');
  return { start, acousticEnd };
}

async function speechCase(model, context, descriptor, pcm, gateEnabled, task) {
  const agent = new CookingAgent({ recipes });
  task?.setup?.(agent);
  let starts = 0;
  let finalAt = null;
  let responseAt = null;
  let errors = 0;
  let action;
  let result;
  const hypothesis = [];
  let speaking;
  const output = new SpeechOutput({ context, piper: true, event: kind => {
    if (kind === 'tts.first_audio') responseAt = clock();
  } });
  const recognizer = new SpeechInput({
    model, rate: 16000, gate: new VoiceGate({ enabled: gateEnabled }),
    start: () => { starts++; }, error: () => { errors++; }, final: text => {
      if (!text) return;
      hypothesis.push(text);
      if (finalAt === null) finalAt = clock();
      if (task && !result) {
        action = intent(text);
        result = agent.execute(action);
        speaking = output.speak(result.text);
      }
    }
  });
  const time = await feed(recognizer, pcm);
  if (speaking) {
    for (let i = 0; output.turn && responseAt === null && i < 140; i++) await sleep(15);
    output.stop('benchmark cleanup');
    await speaking;
  }
  recognizer.close();
  const prediction = hypothesis.join(' ');
  return { id: descriptor.id, source: descriptor.source, reference: descriptor.text, prediction,
    ...edits(descriptor.text, prediction), gate: gateEnabled, starts, errors,
    exact: words(descriptor.text).join(' ') === words(prediction).join(' '),
    action: action?.name ?? null,
    success: task ? Boolean(result?.ok && action.name === task.action && task.expected(agent)) : null,
    leadToFirstOutputMs: responseAt !== null ? responseAt - time.start : null,
    acousticEndToFinalMs: time.acousticEnd !== null && finalAt !== null ? finalAt - time.acousticEnd : null,
    acousticEndToFirstOutputMs: time.acousticEnd !== null && responseAt !== null ? responseAt - time.acousticEnd : null };
}

async function bargeCase(model, context, pcm, enabled) {
  let first;
  let interruption = null;
  let began = null;
  const output = new SpeechOutput({ context, piper: true, event: (kind, details) => {
    if (kind === 'tts.first_audio') first = clock();
    if (kind === 'tts.interrupted' && details.reason === 'barge-in') interruption = clock();
  } });
  const speech = output.speak('Prepare the ingredients for the recipe. Slice the lemon, mince the garlic, and set the chicken aside. Then gather the utensils and read the next recipe step.');
  for (let i = 0; output.turn && first === undefined && i < 300; i++) await sleep(10);
  if (!first) throw Error('Barge-in case had no Piper output');
  const recognizer = new SpeechInput({ model, rate: 16000,
    start: () => { if (enabled) output.stop('barge-in'); }
  });
  const start = clock();
  for (let i = 0; i < Math.min(12, Math.ceil(pcm.length / 320)); i++) {
    const frame = pcm.slice(i * 320, (i + 1) * 320);
    if (began === null && frame.some(x => Math.abs(x) > 0.028)) began = clock();
    recognizer.push(frame);
    await sleep(Math.max(0, start + (i + 1) * 20 - clock()));
  }
  const stillPlaying = Boolean(output.turn);
  recognizer.close();
  output.stop('benchmark cleanup');
  await speech;
  return { enabled, stopped: interruption !== null && !stillPlaying, stillPlaying,
    acousticOnsetToCancelMs: began !== null && interruption !== null ? interruption - began : null };
}

async function visionCases(trigger, injectFault) {
  const images = await Promise.all(['garlic', 'pasta', 'chicken'].map(async label =>
    ({ label, image: await imageSource('/assets/' + label + '.webp') })));
  const scenes = [...images, { label: 'unclear', image: null }, images[0]];
  const canvas = Object.assign(document.createElement('canvas'), { width: 480, height: 300 });
  const drawing = canvas.getContext('2d');
  const full = document.createElement('canvas');
  const small = Object.assign(document.createElement('canvas'), { width: 24, height: 16 });
  const video = Object.assign(document.createElement('video'), { muted: true, playsInline: true });
  document.body.append(video);
  Object.assign(video.style, { width: '1px', height: '1px', position: 'fixed', left: '0', top: '0' });
  const source = canvasVideo(canvas, 0);
  video.srcObject = source.stream;
  const track = source.stream.getVideoTracks()[0];
  const capture = async scene => {
    drawing.fillStyle = '#354337';
    drawing.fillRect(0, 0, canvas.width, canvas.height);
    if (scene.image) {
      const scale = Math.min(canvas.width / scene.image.width, canvas.height / scene.image.height);
      const width = scene.image.width * scale;
      const height = scene.image.height * scale;
      drawing.drawImage(scene.image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
    }
    const painted = new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(Error('Video did not produce a frame')), 4000);
      video.requestVideoFrameCallback(() => { clearTimeout(deadline); resolve(); });
    });
    track.requestFrame();
    await painted;
    return readFrame(video, full, small);
  };
  let simulatedClock = 0;
  let fail = injectFault;
  const loop = new VisionLoop({ now: () => simulatedClock, cooldown: 1, refresh: 100, trigger,
    classify: async (image, signal) => {
      if (fail) {
        fail = false;
        const unavailable = await fetch('/api/benchmark-unavailable', { signal });
        if (!unavailable.ok) throw Error('Injected local endpoint failure');
      }
      return classifyFrame(image, signal);
    }
  });
  const measure = async frame => {
    simulatedClock++;
    const start = clock();
    const observed = await loop.submit(frame);
    return { ...observed, ms: observed.kind === 'vision.skipped' ? null : clock() - start };
  };
  let fault;
  const rows = [];
  try {
    // Calling play before the first manual frame avoids waiting on an empty track.
    void video.play();
    if (injectFault) {
      const first = await capture(scenes[0]);
      const failed = await measure(first);
      const recovered = await measure(first);
      fault = { failure: failed.kind, recovery: recovered.kind, ms: recovered.ms,
        recovered: failed.kind === 'vision.unavailable' && Boolean(recovered.label) };
      loop.reset();
    }
    for (const [index, scene] of scenes.entries()) {
      const videoFrame = await capture(scene);
      for (let repeat = 0; repeat < 4; repeat++) {
        const result = await measure(videoFrame);
        rows.push({ scene: index + 1, frame: repeat + 1, expected: scene.label, ...result,
          correct: result.label === scene.label });
      }
    }
    return { trigger, rows, fault };
  } finally {
    source.close();
    video.remove();
  }
}

function persistenceCase(memory) {
  const profile = crypto.randomUUID();
  const options = { recipes, storage: localStorage, profile, memory };
  const start = clock();
  try {
    const agent = new CookingAgent(options);
    agent.execute({ name: 'remember', servings: 5 });
    agent.execute({ name: 'next' });
    agent.execute({ name: 'setTimer', seconds: 10 });
    agent.execute({ name: 'confirm' });
    agent.execute({ name: 'cancelTimer' });
    const reloaded = new CookingAgent(options);
    const restored = reloaded.state;
    const recovery = restored.step === 1 && restored.timer.deadline === agent.state.timer.deadline && reloaded.pending === null;
    const corrupted = new CookingAgent({ ...options, storage: {
      getItem: () => 'incomplete state', setItem: () => {}
    } });
    const safeDefault = corrupted.state.step === 0 && !corrupted.storageHealthy;
    return { memory, preferenceRecalled: restored.preferences.servings === 5,
      recovered: recovery && safeDefault, ms: clock() - start };
  } finally {
    localStorage.removeItem('cookmate.v2.' + profile);
  }
}

function summarize(raw) {
  const commands = raw.speech.filter(item => item.source === 'piper');
  const human = raw.speech.filter(item => item.source === 'librispeech');
  const baseCommands = commands.filter(item => item.gate);
  function asrStats(rows) {
    return { n: rows.length, exactPct: percent(count(rows, 'exact'), rows.length),
      werPct: percent(rows.reduce((n, row) => n + row.edits, 0), rows.reduce((n, row) => n + row.words, 0)),
      acousticEndToFinalMs: timing(rows.map(row => row.acousticEndToFinalMs)) };
  }
  const voice = [true, false].map(gate => {
    const rows = commands.filter(row => row.gate === gate);
    const silence = raw.speech.filter(row => row.gate === gate && row.source === 'quiet');
    return { gate, ...asrStats(rows), taskSuccessPct: percent(count(rows, 'success'), rows.length),
      successfulTasks: count(rows, 'success'), quietFalseStarts: silence.filter(row => row.starts > 0).length,
      quietTrials: silence.length,
      leadToFirstOutputMs: timing(rows.map(row => row.leadToFirstOutputMs)),
      acousticEndToFirstOutputMs: timing(rows.map(row => row.acousticEndToFirstOutputMs)) };
  });
  const vision = [true, false].map(trigger => {
    const runs = raw.vision.filter(run => run.trigger === trigger);
    const rows = runs.flatMap(run => run.rows);
    const blank = rows.filter(row => row.kind === 'vision.blank');
    const requested = rows.filter(row => !['vision.skipped', 'vision.blank'].includes(row.kind));
    const decoded = requested.filter(row => row.label);
    const firstPerScene = runs.flatMap(run => run.rows.filter(row => row.frame === 1));
    const sum = key => decoded.reduce((n, row) => n + row.tokens[key], 0);
    const completeness = decoded.length > 0 && decoded.every(row => row.tokens.input !== null && row.tokens.output !== null);
    return { trigger, frames: rows.length, requests: requested.length, labeled: decoded.length,
      blankPrechecks: blank.length, systemAccuracyPct: percent(count(decoded, 'correct') + count(blank, 'correct'), requested.length + blank.length),
      frameAccuracyPct: percent(count(decoded, 'correct'), requested.length),
      firstFrameAccuracyPct: percent(count(firstPerScene, 'correct'), firstPerScene.length),
      stableEvents: requested.filter(row => row.kind === 'vision.changed').length,
      correctStableEvents: requested.filter(row => row.kind === 'vision.changed' && row.correct).length,
      latencyMs: timing(decoded.map(row => row.ms)),
      tokenCountedRequests: decoded.filter(row => row.tokens.input !== null && row.tokens.output !== null).length,
      tokens: completeness ? { input: sum('input'), output: sum('output'), total: sum('input') + sum('output') } : null };
  });
  const failures = raw.vision.map(run => run.fault).filter(Boolean);
  return { taskSuccessPct: percent(count(baseCommands, 'success'), baseCommands.length), voice, human: asrStats(human), vision,
    interruption: [true, false].map(enabled => {
      const rows = raw.barge.filter(item => item.enabled === enabled);
      return { enabled, n: rows.length, stopped: count(rows, 'stopped'), latencyMs: timing(rows.map(row => row.acousticOnsetToCancelMs)) };
    }),
    recovery: { provider: count(failures, 'recovered'), providerN: failures.length,
      state: count(raw.persistence, 'recovered'), stateN: raw.persistence.length,
      memory: raw.persistence.filter(row => row.memory).filter(row => row.preferenceRecalled).length,
      noMemory: raw.persistence.filter(row => !row.memory).filter(row => row.preferenceRecalled).length } };
}

async function run() {
  const query = new URLSearchParams(location.search);
  const count = Number(query.get('repeats') ?? 3);
  if (!Number.isInteger(count) || count < 1 || count > 10) throw Error('repeats must be 1 to 10');
  const visionOnly = query.get('suite') === 'vision';
  const config = await fetch('/api/config').then(r => r.json());
  if (!config.vision || (!visionOnly && !config.tts)) throw Error('Required model endpoints are not configured.');
  const context = visionOnly ? null : new AudioContext({ sampleRate: 16000 });
  await context?.resume();
  try {
    let model, human, commands;
    if (!visionOnly) {
      status.textContent = 'Loading Vosk and checking audio fixtures…';
      model = await voiceModel();
      human = await loadClips(context, 'librispeech');
      const commandClips = await loadClips(context, 'piper-commands');
      commands = tasks.map(task => {
        const clip = commandClips.find(item => item.id === task.action && item.text === task.text);
        if (!clip) throw Error('Missing command fixture: ' + task.action);
        return clip.pcm;
      });
    }
    const raw = { repeats: count, scope: visionOnly ? 'vision' : 'all', config, userAgent: navigator.userAgent, beganAt: new Date().toISOString(),
      speech: [], vision: [], barge: [], persistence: [] };
    for (let trial = 1; trial <= count; trial++) {
      status.textContent = 'Run ' + trial + ' of ' + count + ' · vision replay';
      for (const trigger of trial % 2 ? [true, false] : [false, true]) {
        const item = await visionCases(trigger, trigger);
        raw.vision.push({ trial, ...item });
      }
      if (visionOnly) continue;
      for (const gate of trial % 2 ? [true, false] : [false, true]) {
        status.textContent = 'Run ' + trial + ' of ' + count + ' · voice, VAD ' + (gate ? 'on' : 'off');
        for (const [index, task] of tasks.entries()) {
          const descriptor = { id: task.action, text: task.text, source: 'piper' };
          raw.speech.push({ trial, ...await speechCase(model, context, descriptor, commands[index], gate, task) });
        }
        const quiet = Float32Array.from({ length: 3200 }, (_, index) => Math.sin(index) * 0.003);
        raw.speech.push({ trial, ...await speechCase(model, context, { id: 'quiet', text: '', source: 'quiet' }, quiet, gate) });
        raw.persistence.push({ trial, ...persistenceCase(gate) });
        raw.barge.push({ trial, ...await bargeCase(model, context, commands[0], gate) });
      }
      status.textContent = 'Run ' + trial + ' of ' + count + ' · public human speech';
      for (const utterance of human) raw.speech.push({ trial, ...await speechCase(model, context,
        { ...utterance, source: 'librispeech' }, utterance.pcm, true) });
    }
    return { ...raw, endedAt: new Date().toISOString(), summary: summarize(raw) };
  } finally {
    await context?.close();
  }
}

button.addEventListener('click', async () => {
  button.disabled = true;
  save.disabled = true;
  display.textContent = '';
  display.dataset.state = 'running';
  try {
    results = await run();
    display.textContent = JSON.stringify(results, null, 2);
    display.dataset.state = 'complete';
    status.textContent = 'Benchmark complete.';
    save.disabled = false;
  } catch (error) {
    display.textContent = String(error);
    display.dataset.state = 'error';
    status.textContent = 'Benchmark failed.';
  } finally {
    button.disabled = false;
  }
});
save.addEventListener('click', () => {
  const href = URL.createObjectURL(new Blob([JSON.stringify(results, null, 2) + '\n'], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href, download: 'cookmate-benchmark.json' }).click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
});
