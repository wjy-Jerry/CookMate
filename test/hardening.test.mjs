import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CookingAgent, intent } from '../realtime/agent.mjs';
import { classifyFrame, modelLabel, VisionLoop } from '../realtime/perception.mjs';
import { SamplingPolicy, SceneState } from '../realtime/vision-policy.mjs';
import { SpeechOutput } from '../realtime/speech.mjs';
import { TraceBuffer } from '../realtime/trace.mjs';

const recipes = [{ ingredients: [['Garlic', 3, 'cloves']], steps: [['Prepare', 'Mince the garlic'], ['Serve', 'Plate']] }];
const storage = () => {
  const data = new Map();
  return { getItem: key => data.get(key), setItem: (key, value) => data.set(key, value) };
};

test('tool receipt prevents duplicate durable mutation after reload', () => {
  const options = { recipes, storage: storage() };
  const first = new CookingAgent(options);
  assert.equal(first.execute({ name: 'next' }, 'next-request-01').durable, true);
  const recovered = new CookingAgent(options);
  assert.equal(recovered.execute({ name: 'next' }, 'next-request-01').duplicate, true);
  assert.equal(recovered.state.step, 1);
  assert.equal(recovered.state.done, false);
});

test('durability status reports storage write failure while bounded in-page dedupe still works', () => {
  const agent = new CookingAgent({ recipes, storage: { getItem: () => null, setItem: () => { throw Error('disk'); } } });
  assert.equal(agent.execute({ name: 'next' }, 'next-request-02').durable, false);
  assert.equal(agent.execute({ name: 'next' }, 'next-request-02').duplicate, true);
});

test('source-linked lookup uses serving memory and does not expose visual safety predictions', () => {
  const options = { recipes, storage: storage() };
  new CookingAgent(options).execute({ name: 'remember', servings: 4 });
  const agent = new CookingAgent(options);
  const result = agent.execute(intent('How many garlic cloves?'));
  assert.equal(result.ok, false);
  const amount = agent.execute(intent('How much garlic do I need?'));
  assert.equal(amount.quantity, 6);
  assert.deepEqual(amount.sources, [{ recipe: 0, kind: 'ingredient', number: 1 }]);
  assert.equal(agent.execute(intent('Which step uses garlic')).sources[0].number, 1);
  assert.equal(agent.execute(intent('Is it safe')).ok, false);
  assert.equal(new CookingAgent({ ...options, retrieval: false }).execute(intent('How much garlic')).ok, false);
});

test('vision rejects malformed model output and suppresses low scores or expired labels', () => {
  assert.throws(() => modelLabel([]));
  assert.equal(modelLabel('A bowl.'), 'bowl');
  assert.equal(modelLabel('safe to eat'), 'unclear');
  const state = new SceneState({ ttl: 200 });
  assert.equal(state.observe({ label: 'knife', score: .18 }, 0).kind, 'vision.uncertain');
  assert.equal(state.observe({ label: 'bowl', score: .8 }, 10).kind, 'vision.observed');
  assert.equal(state.observe({ label: 'bowl', score: .8 }, 20).kind, 'vision.changed');
  state.expire(220);
  assert.equal(state.label, null);
});

test('adaptive sampling probes changed input earlier and static input later', () => {
  const adaptive = new SamplingPolicy({ mode: 'adaptive', cooldown: 1000, refresh: 5000 });
  assert.equal(adaptive.due(0, { difference: 1, consecutiveDifference: 1 }), true);
  assert.equal(adaptive.due(600, { difference: .2, consecutiveDifference: .2 }), true);
  for (const time of [700, 800, 900, 1000, 1010]) {
    assert.equal(adaptive.due(time, { difference: 0, consecutiveDifference: 0 }), false);
  }
  assert.equal(adaptive.due(2000, { difference: 0, consecutiveDifference: 0 }), false);
  assert.equal(adaptive.due(5600, { difference: 0, consecutiveDifference: 0 }), true);
});

test('idempotent frame reads retry a network fault but do not retry invalid requests', async () => {
  let calls = 0;
  const signal = new AbortController().signal;
  const fetcher = async () => {
    if (++calls === 1) throw new TypeError('network offline');
    return Response.json({ label: 'bowl' });
  };
  assert.equal((await classifyFrame('frame', signal, { fetcher, retryDelay: 0 })).attempts, 2);
  await assert.rejects(classifyFrame('frame', signal, { fetcher: async () => {
    calls++;
    return new Response(null, { status: 400 });
  }, retryDelay: 0 }));
  assert.equal(calls, 3);
});

test('consecutive barge-ins stop separate playback turns without reviving stale work', async () => {
  const interrupted = [];
  const voice = new SpeechOutput({ piper: true, event: (type, data) => {
    if (type === 'tts.interrupted') interrupted.push(data.traceId);
  } });
  voice.stream = async (_, signal, started) => {
    started();
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    started();
  };
  const first = voice.speak('first', 'first-request');
  assert.equal(voice.stop('barge-in'), true);
  const second = voice.speak('second', 'second-request');
  assert.equal(voice.stop('barge-in'), true);
  await Promise.all([first, second]);
  assert.deepEqual(interrupted, ['first-request', 'second-request']);
  assert.equal(voice.turn, null);
});

test('metadata trace has fixed bound and no raw input or output', () => {
  const trace = new TraceBuffer(2, () => 2);
  for (const ms of [10, 20, 30]) trace.add('agent.tool', { ms, text: 'never stored' });
  assert.equal(trace.events.length, 2);
  assert.equal('text' in trace.events[0], false);
  assert.deepEqual(trace.summary(), [{ event: 'agent.tool', count: 2, p50: 20, p95: 30 }]);
});
