import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CookingAgent, duration, intent } from '../realtime/agent.mjs';

const recipes = [{ steps: [['Prepare', 'Gather tools'], ['Cook', 'Stir']] },
  { steps: [['Serve', 'Plate']] }];
function session() {
  const entries = new Map();
  let time = 1_000_000;
  const options = { recipes, now: () => time, storage: {
    getItem: key => entries.get(key), setItem: (key, value) => entries.set(key, value)
  } };
  return { agent: new CookingAgent(options), options, entries, advance: ms => { time += ms; } };
}

test('recognizes bounded compound durations', () => {
  for (const [source, value] of [['twenty one seconds', 21], ['2 minutes and three seconds', 123],
    ['one hour and two minutes and nine seconds', 3729], ['10 seconds extra', 0],
    ['one or ten seconds', 0], ['24 hours', 0], ['zero minutes', 0], ['0 seconds and an hour', 3600]]) {
    assert.equal(duration(source), value, source);
  }
});

test('dispatches exact intents and rejects ambiguous commands', () => {
  assert.deepEqual(intent('Hey CookMate, set a timer for twenty-one seconds!'), { name: 'setTimer', seconds: 21 });
  assert.deepEqual(intent('I cook for four'), { name: 'remember', servings: 4 });
  assert.deepEqual(intent('next or previous step'), { name: 'unknown' });
  assert.deepEqual(intent('constructor'), { name: 'unknown' });
});

test('walks recipe transitions and reverses completion', () => {
  const { agent } = session();
  assert.equal(agent.execute({ name: 'previous' }).ok, false);
  assert.equal(agent.execute({ name: 'next' }).ok, true);
  assert.equal(agent.state.step, 1);
  agent.execute({ name: 'next' });
  assert.equal(agent.state.done, true);
  assert.equal(agent.execute({ name: 'next' }).ok, false);
  agent.execute({ name: 'previous' });
  assert.equal(agent.state.done, false);
  assert.equal(agent.execute({ name: 'select', recipe: 8 }).ok, false);
  agent.execute({ name: 'select', recipe: 1 });
  assert.equal(agent.state.step, 0);
  assert.match(agent.execute({ name: 'status' }).text, /Serve/);
});

test('validates, confirms, pauses, resumes and expires one timer', () => {
  const { agent, advance } = session();
  assert.equal(agent.execute({ name: 'setTimer', seconds: 0 }).ok, false);
  assert.equal(agent.execute({ name: 'setTimer', seconds: 5 }).confirm, true);
  assert.equal(agent.state.timer, null);
  assert.equal(agent.execute({ name: 'confirm' }).applied, 'setTimer');
  advance(2000);
  agent.execute({ name: 'pause' });
  assert.equal(agent.state.timer.remaining, 3000);
  advance(2000);
  assert.equal(agent.tick(), null);
  agent.execute({ name: 'resume' });
  advance(3000);
  assert.equal(agent.tick().kind, 'timer.elapsed');
  assert.equal(agent.tick(), null);
  assert.equal(agent.execute({ name: 'resume' }).ok, false);
  assert.equal(agent.execute({ name: 'cancelTimer' }).ok, false);
});

test('expires and invalidates pending timer intent', () => {
  const { agent, advance } = session();
  agent.execute({ name: 'setTimer', seconds: 5 });
  advance(15000);
  assert.equal(agent.execute({ name: 'confirm' }).ok, false);
  agent.execute({ name: 'setTimer', seconds: 5 });
  agent.execute({ name: 'repeat' });
  assert.equal(agent.execute({ name: 'confirm' }).ok, false);
  agent.execute({ name: 'setTimer', seconds: 5 });
  agent.execute({ name: 'decline' });
  assert.equal(agent.execute({ name: 'confirm' }).ok, false);
});

test('requires confirmation before cancelling an active timer', () => {
  const { agent } = session();
  agent.execute({ name: 'setTimer', seconds: 5 });
  agent.execute({ name: 'confirm' });
  agent.execute({ name: 'cancelTimer' });
  assert.equal(agent.state.timer.mode, 'running');
  assert.equal(agent.execute({ name: 'confirm' }).applied, 'cancelTimer');
  assert.equal(agent.state.timer, null);
});

test('recovers persisted task and timer deadline but clears transient confirmation', () => {
  const { agent, options, advance } = session();
  agent.execute({ name: 'next' });
  agent.execute({ name: 'setTimer', seconds: 5 });
  agent.execute({ name: 'confirm' });
  agent.execute({ name: 'cancelTimer' });
  advance(5000);
  const reloaded = new CookingAgent(options);
  assert.equal(reloaded.state.step, 1);
  assert.equal(reloaded.state.timer.mode, 'elapsed');
  assert.equal(reloaded.pending, null);
});

test('isolates preference storage by profile and supports memory ablation and deletion', () => {
  const { agent, options } = session();
  assert.equal(agent.execute({ name: 'remember', servings: 20 }).ok, false);
  agent.execute({ name: 'remember', servings: 5 });
  assert.equal(new CookingAgent(options).state.preferences.servings, 5);
  assert.equal(new CookingAgent({ ...options, profile: 'guest' }).state.preferences.servings, 2);
  const disabled = new CookingAgent({ ...options, memory: false });
  assert.equal(disabled.execute({ name: 'remember', servings: 5 }).ok, false);
  assert.equal(disabled.state.preferences.servings, 2);
  agent.execute({ name: 'clearMemory' });
  assert.equal(new CookingAgent(options).state.preferences.servings, 2);
});

test('recovers from invalid data and continues with storage disabled by the browser', () => {
  const { entries, options } = session();
  entries.set('cookmate.v2.default', 'invalid JSON');
  const agent = new CookingAgent(options);
  assert.equal(agent.storageHealthy, false);
  assert.equal(agent.state.step, 0);
  agent.execute({ name: 'next' });
  assert.equal(agent.storageHealthy, true);
  const offline = new CookingAgent({ ...options, storage: { getItem: () => null,
    setItem: () => { throw Error('quota'); } } });
  offline.execute({ name: 'next' });
  assert.equal(offline.state.step, 1);
  assert.equal(offline.storageHealthy, false);
});
