import { CookingAgent, intent } from './agent.mjs';
import { classifyFrame, readFrame, VisionLoop } from './perception.mjs';
import { attachMicrophone, SpeechInput, SpeechOutput, voiceModel } from './speech.mjs';
import { sampleVideo } from './video.mjs';
import { TraceBuffer } from './trace.mjs';

const $ = id => document.getElementById(id);
const video = $('video');
const fullCanvas = document.createElement('canvas');
const smallCanvas = Object.assign(document.createElement('canvas'), { width: 24, height: 16 });
const amount = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });
let storage;
try { storage = globalThis.localStorage; } catch { /* The current tab still supports cooking. */ }
const agent = new CookingAgent({ recipes, storage });
const vision = new VisionLoop({ classify: classifyFrame });
const trace = new TraceBuffer();
let camera;
let cameraEpoch = 0;
let microphone;
let micEpoch = 0;
let disconnectMic;
let context;
let speaker;
let config = { vision: false, tts: false };

function log(kind, detail) {
  const row = document.createElement('li');
  row.textContent = [new Date().toLocaleTimeString(), kind, detail].filter(Boolean).join(' · ');
  $('events').prepend(row);
  if ($('events').children.length > 30) $('events').lastElementChild.remove();
}

function measure(kind, values) {
  trace.add(kind, values);
  $('perf-rows').replaceChildren(...trace.summary().map(row => {
    const line = document.createElement('tr');
    for (const value of [row.event, row.count, row.p50.toFixed(1), row.p95.toFixed(1)]) {
      const cell = document.createElement('td');
      cell.textContent = value;
      line.append(cell);
    }
    return line;
  }));
}

function display(text, sources = []) {
  $('response').textContent = text;
  $('response-source').hidden = !sources.length;
  $('response-source').textContent = sources.map(source => recipes[source.recipe].name + ' · ' +
    (source.kind === 'step' ? 'step ' : 'ingredient ') + source.number).join(' / ');
}

function output(text, traceId, sources) {
  display(text, sources);
  if ($('voice-output').checked) {
    speaker ??= new SpeechOutput({ context: audio(), piper: config.tts,
      event: (kind, meta) => {
        log(kind, meta?.reason || meta?.engine);
        if (kind === 'tts.headers') {
          measure('tts.synthesis', { traceId: meta.traceId, ms: meta.synthesisMs });
          measure('audio.response_headers', { traceId: meta.traceId, ms: meta.headerMs });
        }
        if (kind === 'tts.first_pcm') measure('audio.header_to_pcm', { traceId: meta.traceId, ms: meta.fromHeadersMs });
        if (kind === 'tts.first_audio') measure('audio.schedule_lead', { traceId: meta.traceId, ms: meta.scheduledMs });
        if (kind === 'tts.interrupted') measure(kind, { traceId: meta.traceId, status: meta.reason });
        if (kind === 'tts.unavailable') $('mic-status').textContent = 'Local speech output unavailable. Responses remain visible.';
      }
    });
    void speaker.speak(text, traceId);
  }
}

function audio() {
  context ??= new AudioContext({ sampleRate: 16000 });
  return context;
}

function render() {
  const state = agent.state;
  const recipe = recipes[state.recipe];
  const step = recipe.steps[state.step];
  const src = '/assets/' + recipe.photo + '.webp';
  if ($('recipe-photo').getAttribute('src') !== src) $('recipe-photo').src = src;
  $('recipe').value = state.recipe;
  $('recipe-heading').textContent = state.done ? 'Recipe complete' : step[0];
  $('instruction').textContent = state.done ? 'Choose a recipe to start another session.' : step[1];
  $('step-count').textContent = 'Step ' + (state.step + 1) + ' of ' + recipe.steps.length;
  $('progress').max = recipe.steps.length;
  $('progress').value = state.step + 1;
  $('previous').disabled = state.step === 0 && !state.done;
  $('next').disabled = state.done;
  $('next').textContent = state.step === recipe.steps.length - 1 ? 'Finish' : 'Next step';
  $('default-timer').disabled = state.done;
  $('confirm-box').hidden = !agent.pending;
  $('local-state').textContent = storage && agent.storageHealthy ? 'Local session' : 'Session storage unavailable';
  const servings = state.preferences.servings;
  $('ingredient-summary').textContent = 'Ingredients for ' + servings + (servings === 1 ? ' serving' : ' servings');
  $('ingredients').replaceChildren(...recipe.ingredients.map(([name, quantity, unit]) => {
    const item = document.createElement('li');
    const count = document.createElement('span');
    count.textContent = amount.format(quantity * servings / 2) + ' ' + unit;
    item.append(name, count);
    return item;
  }));
  updateClock();
}

function updateClock() {
  const timer = agent.state.timer;
  const seconds = timer?.mode === 'running' ? Math.max(0, Math.ceil((timer.deadline - Date.now()) / 1000))
    : timer?.mode === 'paused' ? Math.ceil(timer.remaining / 1000) : 0;
  const clock = [Math.floor(seconds / 60), seconds % 60].map(value => String(value).padStart(2, '0')).join(':');
  $('clock').textContent = timer ? clock : '—';
  $('timer-state').textContent = ({ running: 'Timer running', paused: 'Timer paused', elapsed: 'Timer complete' })[timer?.mode] ?? 'Timer';
  $('pause').hidden = timer?.mode !== 'running';
  $('resume').hidden = timer?.mode !== 'paused';
  $('cancel-timer').hidden = !timer || timer.mode === 'elapsed';
}

function command(action, source = 'touch', traceId = crypto.randomUUID()) {
  const elapsed = agent.tick();
  if (elapsed) log(elapsed.kind);
  if (action.name === 'inspect') {
    log('tool.inspect', source);
    void observe(true, traceId);
    return;
  }
  const started = performance.now();
  const result = agent.execute(action, traceId);
  measure('agent.tool', { traceId, ms: performance.now() - started, status: result.ok ? 'ok' : 'rejected' });
  log('tool.' + result.name, [source, result.ok ? 'ok' : 'rejected', result.applied].filter(Boolean).join(' / '));
  render();
  if (action.name === 'remember' || action.name === 'clearMemory') $('servings').value = agent.state.preferences.servings;
  if (action.name === 'interrupt') {
    speaker?.stop(source);
    display(result.text);
  } else output(result.text, traceId, result.sources);
}

async function observe(manual, traceId = crypto.randomUUID()) {
  if (!config.vision) {
    if (manual) display('Start the local vision provider to analyze a frame.');
    return;
  }
  const frame = readFrame(video, fullCanvas, smallCanvas);
  if (!frame || !camera) {
    if (manual) display('Start your camera or play the sample video.');
    return;
  }
  const epoch = cameraEpoch;
  if (manual) $('vision-status').textContent = 'Analyzing frame…';
  const event = await vision.submit(frame, { manual, traceId });
  if (epoch !== cameraEpoch || event.kind === 'vision.stale') return;
  if (event.kind === 'vision.busy') {
    if (manual) $('vision-status').textContent = 'An analysis is already in progress.';
    return;
  }
  if (event.kind === 'vision.skipped') return;
  log(event.kind, event.label);
  measure('vision.request', { traceId, ms: event.ms, status: event.kind });
  if (event.kind === 'vision.unavailable') {
    $('vision-status').textContent = 'Vision unavailable. You can keep cooking and retry.';
    if (manual) display('Vision is unavailable. Try another frame.');
    return;
  }
  const label = event.label;
  const identified = !['other', 'unclear'].includes(label);
  const description = identified ? 'Possible match: ' + label + '.' : event.kind === 'vision.uncertain'
    ? 'Low confidence. Try a steadier, well-lit view.' : 'No supported item identified.';
  $('vision-status').textContent = description;
  if (manual) output(description, traceId);
  if (event.kind === 'vision.changed') {
    const recipe = recipes[agent.state.recipe];
    const ingredient = recipe.ingredients.find(item => item[0].toLowerCase().includes(label));
    if (ingredient && !manual && !agent.pending && !speaker?.turn) {
      display('Possible ' + label + ' in view. Check it against the ingredient list.');
    }
  }
}

function stopCamera() {
  cameraEpoch++;
  camera?.close();
  camera = null;
  video.srcObject = null;
  vision.reset();
  $('video-placeholder').hidden = false;
  $('camera').textContent = 'Start camera';
  $('sample').textContent = 'Play sample video';
  $('inspect').disabled = true;
  $('auto').checked = false;
  $('auto').disabled = true;
  $('vision-status').textContent = config.vision ? 'Vision ready when video is active.' : 'Local vision provider not configured.';
}

async function startVideo(mode) {
  const wasActive = camera?.mode === mode;
  stopCamera();
  if (wasActive) return;
  const epoch = cameraEpoch;
  try {
    let source;
    if (mode === 'camera') {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 480 } }, audio: false
      });
      source = { stream, close: () => stream.getTracks().forEach(track => track.stop()) };
    } else source = await sampleVideo();
    if (epoch !== cameraEpoch) return source.close();
    camera = { ...source, mode };
    video.srcObject = source.stream;
    await video.play();
    if (epoch !== cameraEpoch) return;
    source.stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (epoch === cameraEpoch) stopCamera();
    }, { once: true });
    $('video-placeholder').hidden = true;
    $(mode).textContent = mode === 'camera' ? 'Stop camera' : 'Stop sample video';
    $('inspect').disabled = !config.vision;
    $('auto').disabled = !config.vision;
    log('video.started', mode);
  } catch {
    if (epoch !== cameraEpoch) return;
    stopCamera();
    $('vision-status').textContent = 'Video could not start. Check device access or try the sample video.';
  }
}

function stopMic() {
  micEpoch++;
  disconnectMic?.();
  disconnectMic = null;
  microphone?.getTracks().forEach(track => track.stop());
  microphone = null;
  $('mic').textContent = 'Start microphone';
  $('mic-status').textContent = 'Microphone off';
  $('transcript').textContent = '';
}

async function toggleMic() {
  if (microphone || $('mic').textContent === 'Cancel microphone setup') return stopMic();
  const epoch = ++micEpoch;
  $('mic').textContent = 'Cancel microphone setup';
  $('mic-status').textContent = 'Starting microphone and local Vosk…';
  try {
    await audio().resume();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: {
      channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false
    } });
    if (epoch !== micEpoch) return stream.getTracks().forEach(track => track.stop());
    microphone = stream;
    const model = await voiceModel();
    if (epoch !== micEpoch) return;
    const input = new SpeechInput({
      model, rate: audio().sampleRate,
      start: () => { speaker?.stop('barge-in'); $('mic-status').textContent = 'Speech detected'; },
      partial: text => { $('transcript').textContent = text; },
      final: (text, timing) => {
        if (epoch !== micEpoch) return;
        $('transcript').textContent = text;
        $('mic-status').textContent = 'Listening';
        measure('asr.flush_to_final', { traceId: timing.traceId, ms: timing.endedAt - timing.flushAt });
        if (text) command(intent(text), 'voice', timing.traceId);
      },
      error: () => { $('mic-status').textContent = 'Speech was not decoded. Try again or type a command.'; }
    });
    const detach = await attachMicrophone(audio(), stream, input);
    if (epoch !== micEpoch) return detach();
    disconnectMic = detach;
    stream.getAudioTracks()[0]?.addEventListener('ended', () => {
      if (epoch === micEpoch) stopMic();
    }, { once: true });
    $('mic').textContent = 'Stop microphone';
    $('mic-status').textContent = 'Listening';
    log('mic.started');
  } catch {
    if (epoch !== micEpoch) return;
    stopMic();
    $('mic-status').textContent = 'Microphone or Vosk unavailable. Typed commands are available.';
  }
}

for (const [index, recipe] of recipes.entries()) $('recipe').add(new Option(recipe.name, index));
$('servings').value = agent.state.preferences.servings;
for (const button of document.querySelectorAll('[data-command]')) {
  button.addEventListener('click', () => command({ name: button.dataset.command }));
}
$('recipe').addEventListener('change', event => command({ name: 'select', recipe: Number(event.target.value) }));
$('default-timer').addEventListener('click', () => command({
  name: 'setTimer', seconds: recipes[agent.state.recipe].steps[agent.state.step][2]
}));
$('remember').addEventListener('click', () => command({ name: 'remember', servings: $('servings').valueAsNumber }));
$('command-form').addEventListener('submit', event => {
  event.preventDefault();
  command(intent($('command').value), 'text');
  $('command').value = '';
});
$('camera').addEventListener('click', () => void startVideo('camera'));
$('sample').addEventListener('click', () => void startVideo('sample'));
$('inspect').addEventListener('click', () => void observe(true));
$('sampling').addEventListener('change', event => { vision.policy.mode = event.target.value; vision.reset(); });
$('export-trace').addEventListener('click', () => {
  const href = URL.createObjectURL(new Blob([JSON.stringify(trace.events, null, 2)], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href, download: 'cookmate-session-trace.json' }).click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
});
$('mic').addEventListener('click', () => void toggleMic());
$('voice-output').addEventListener('change', () => {
  if ($('voice-output').checked && config.tts) void audio().resume();
  if (!$('voice-output').checked) speaker?.stop('disabled');
});
addEventListener('pagehide', () => {
  stopCamera();
  stopMic();
  speaker?.stop('page closed');
});
setInterval(() => {
  const event = agent.tick();
  if (event) { output(event.text); log(event.kind); }
  $('confirm-box').hidden = !agent.pending;
  updateClock();
}, 250);
setInterval(() => { if ($('auto').checked) void observe(false); }, 650);
render();
try { config = await fetch('/api/config').then(response => response.json()); }
catch { log('config.unavailable'); }
if (camera) {
  $('inspect').disabled = !config.vision;
  $('auto').disabled = !config.vision;
}
$('vision-status').textContent = config.vision ? 'Vision ready when video is active.' : 'Local vision provider not configured.';
