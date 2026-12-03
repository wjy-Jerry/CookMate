import { test } from 'node:test';
import assert from 'node:assert/strict';
import { difference, hasSceneDetail, VisionLoop } from '../realtime/perception.mjs';
import { VoiceGate } from '../realtime/vad.mjs';
import { SpeechInput, SpeechOutput } from '../realtime/speech.mjs';

const pcm = level => new Float32Array(320).fill(level);
const frame = level => ({ sample: Uint8Array.from([level, level]), image: () => 'frame' });

test('energy VAD uses pre-roll, release hysteresis and silence end', () => {
  const gate = new VoiceGate({ endFrames: 3 });
  assert.equal(gate.push(pcm(0)), null);
  assert.equal(gate.push(pcm(0.03)), null);
  assert.equal(gate.push(pcm(0.03)), null);
  assert.equal(gate.push(pcm(0.03)).audio.length, 4);
  assert.equal(gate.push(pcm(0)).end, false);
  assert.equal(gate.push(pcm(0.01)).end, false);
  assert.equal(gate.push(pcm(0)).end, false);
  assert.equal(gate.push(pcm(0)).end, false);
  assert.equal(gate.push(pcm(0)).end, true);
  assert.equal(gate.push(pcm(0)), null);
});

test('VAD ablation accepts silence and maximum turn length still bounds input', () => {
  const gate = new VoiceGate({ enabled: false, maxFrames: 2 });
  assert.equal(gate.push(pcm(0)).start, true);
  assert.equal(gate.push(pcm(0)).end, true);
  assert.equal(gate.push(pcm(0)).start, true);
});

test('compares raw frame thumbnails and debounces stable scene changes', async () => {
  let at = 0;
  let calls = 0;
  const loop = new VisionLoop({
    classify: async () => ({ label: 'garlic', tokens: { input: 1, output: 1 } }),
    now: () => at, cooldown: 100, refresh: 1000
  });
  const submit = async value => { calls++; return loop.submit(frame(value)); };
  assert.equal(difference(Uint8Array.of(0, 255), Uint8Array.of(255, 255)), 0.5);
  assert.equal((await submit(10)).kind, 'vision.observed');
  at += 100;
  assert.equal((await submit(10)).kind, 'vision.changed');
  at += 100;
  assert.equal((await submit(10)).kind, 'vision.skipped');
  at += 100;
  assert.equal((await submit(240)).kind, 'vision.observed');
  assert.equal(calls, 4);
});

test('does not overlap vision requests and ignores results after stop', async () => {
  let finish;
  let signal;
  const loop = new VisionLoop({ classify: (_, abort) => {
    signal = abort;
    return new Promise(resolve => { finish = resolve; });
  } });
  const old = loop.submit(frame(10));
  assert.equal((await loop.submit(frame(20), { manual: true })).kind, 'vision.busy');
  loop.reset();
  assert.equal(signal.aborted, true);
  finish({ label: 'pasta' });
  assert.equal((await old).kind, 'vision.stale');
});

test('returns unclear for a near-uniform frame without encoding or calling a model', async () => {
  assert.equal(hasSceneDetail(Uint8Array.of(8, 40, 80, 10, 43, 84)), false);
  assert.equal(hasSceneDetail(Uint8Array.of(8, 40, 80, 18, 40, 80)), true);
  const loop = new VisionLoop({ classify: () => assert.fail('blank frame reached the model') });
  const result = await loop.submit({ sample: Uint8Array.of(9, 8, 9), hasDetail: false,
    image: () => assert.fail('blank frame was encoded') });
  assert.equal(result.kind, 'vision.blank');
  assert.equal(result.label, 'unclear');
});

test('returns recoverable provider errors and retries unchanged failed scenes', async () => {
  let calls = 0;
  const loop = new VisionLoop({ cooldown: 0, classify: async () => {
    if (++calls === 1) throw Error('provider down');
    return { label: 'pasta' };
  } });
  assert.equal((await loop.submit(frame(10))).kind, 'vision.unavailable');
  assert.equal((await loop.submit(frame(10))).label, 'pasta');
});

test('collects emitted ASR segments and flushes each voice turn once', () => {
  let rec;
  class Recognizer {
    constructor() { this.handlers = {}; rec = this; }
    on(type, handler) { this.handlers[type] = handler; }
    acceptWaveformFloat() { this.handlers.result({ result: { text: 'next' } }); }
    retrieveFinalResult() { this.handlers.result({ result: { text: 'step' } }); }
    remove() { this.removed = true; }
  }
  const utterances = [];
  const input = new SpeechInput({ model: { KaldiRecognizer: Recognizer }, rate: 16000,
    gate: new VoiceGate({ enabled: false }), final: value => utterances.push(value) });
  input.push(pcm(1));
  input.flush();
  assert.deepEqual(utterances, ['next step']);
  assert.equal(rec.removed, true);
  assert.equal(input.flush(), false);
});

test('aborts current speech turn when barge-in arrives', async () => {
  const events = [];
  const output = new SpeechOutput({ piper: true, event: (kind, detail) => events.push([kind, detail]) });
  output.stream = async (_, signal, started) => {
    started();
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
  };
  const request = output.speak('Cook for two minutes.');
  assert.equal(output.stop('barge-in'), true);
  await request;
  assert.deepEqual(events.map(event => event[0]), ['tts.first_audio', 'tts.interrupted']);
  assert.equal(output.stop(), false);
});
