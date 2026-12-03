import { lookupRecipe } from './recipe-lookup.mjs';

const MAX_TIMER = 86_399;
const initial = () => ({
  version: 1, recipe: 0, step: 0, done: false, timer: null, preferences: { servings: 2 }
});

const small = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tens = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const numbers = new Map(small.map((word, value) => [word, value]));
tens.forEach((word, index) => numbers.set(word, (index + 2) * 10));
numbers.set('a', 1);
numbers.set('an', 1);

function number(words) {
  if (/^\d+$/.test(words)) return Number(words);
  const parts = words.split(' ');
  if (parts.length === 1) return numbers.get(parts[0]);
  if (parts.length === 2 && tens.includes(parts[0]) && small.slice(1, 10).includes(parts[1])) {
    return numbers.get(parts[0]) + numbers.get(parts[1]);
  }
}

export function duration(text) {
  const parts = text.matchAll(/((?:\d+|[a-z]+)(?: [a-z]+)?) (hours?|minutes?|seconds?)(?: and|$)/g);
  let seconds = 0;
  let consumed = '';
  for (const [match, words, unit] of parts) {
    const value = number(words);
    if (value === undefined) return 0;
    seconds += value * ({ h: 3600, m: 60, s: 1 }[unit[0]]);
    consumed += (consumed ? ' ' : '') + match;
  }
  return consumed === text && Number.isSafeInteger(seconds) && seconds > 0 && seconds <= MAX_TIMER ? seconds : 0;
}

export function intent(input) {
  const text = input.toLowerCase().replace(/[.,!?-]/g, ' ').trim().replace(/\s+/g, ' ')
    .replace(/^(?:hey )?cook ?mate(?: |$)/, '');
  const aliases = {
    'next': 'next', 'next step': 'next', 'previous': 'previous', 'previous step': 'previous',
    'go back': 'previous', 'repeat': 'repeat', 'repeat step': 'repeat', 'status': 'status',
    'where am i': 'status', 'pause timer': 'pause', 'pause the timer': 'pause',
    'resume timer': 'resume', 'resume the timer': 'resume', 'cancel timer': 'cancelTimer',
    'cancel the timer': 'cancelTimer', 'stop the timer': 'cancelTimer',
    'confirm': 'confirm', 'yes': 'confirm', 'cancel': 'decline', 'no': 'decline',
    'stop': 'interrupt', 'what do you see': 'inspect', 'look': 'inspect',
    'clear memory': 'clearMemory'
  };
  if (Object.hasOwn(aliases, text)) return { name: aliases[text] };
  const timer = /^(?:set|start|change) (?:a |the )?timer (?:for|to) (.+)$/.exec(text);
  if (timer) return { name: 'setTimer', seconds: duration(timer[1]) };
  const servings = /^(?:remember |set )?(?:servings (?:to|for) |i cook for )(.+)$/.exec(text);
  if (servings) return { name: 'remember', servings: number(servings[1]) };
  if (/^(?:is |how (?:do i know|can i tell))/.test(text) && /\b(?:done|safe|cooked|dangerous|raw)\b/.test(text)) return { name: 'safety' };
  const amount = /^how (?:much|many) (.+?)(?: (?:do i need|should i use))?$/.exec(text);
  if (amount) return { name: 'lookup', topic: 'amount', query: amount[1] };
  const step = /^which step (?:uses?|adds?|mentions?) (.+)$/.exec(text);
  if (step) return { name: 'lookup', topic: 'step', query: step[1] };
  return { name: 'unknown' };
}

const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const validTimer = timer => timer === null || (timer && (
  (timer.mode === 'running' && Number.isSafeInteger(timer.deadline) && timer.deadline > 0) ||
  (timer.mode === 'paused' && integer(timer.remaining, 1, MAX_TIMER * 1000)) ||
  timer.mode === 'elapsed'
));
const requestId = value => typeof value === 'string' && /^[a-z0-9-]{8,48}$/i.test(value);

export class CookingAgent {
  constructor({ recipes, storage, profile = 'default', now = Date.now, memory = true, retrieval = true }) {
    this.recipes = recipes;
    this.storage = storage;
    this.key = 'cookmate.v2.' + profile;
    this.now = now;
    this.memory = memory;
    this.retrieval = retrieval;
    this.state = initial();
    this.pending = null;
    this.storageHealthy = true;
    try {
      const saved = JSON.parse(storage?.getItem(this.key) ?? 'null');
      if (saved?.version === 1 && integer(saved.recipe, 0, recipes.length - 1) &&
          integer(saved.step, 0, recipes[saved.recipe].steps.length - 1) &&
          typeof saved.done === 'boolean' && validTimer(saved.timer)) {
        this.state = {
          version: 1, recipe: saved.recipe, step: saved.step, done: saved.done,
          timer: saved.timer,
          preferences: { servings: memory && integer(saved.preferences?.servings, 1, 12) ? saved.preferences.servings : 2 },
          receipts: Array.isArray(saved.receipts) ? saved.receipts.filter(requestId).slice(-16) : []
        };
      }
    } catch {
      this.storageHealthy = false;
    }
    this.tick();
  }

  save(state) {
    this.state = state;
    if (!this.storage || this.inOperation) return;
    try {
      const snapshot = this.memory ? state : { ...state, preferences: { servings: 2 } };
      this.storage.setItem(this.key, JSON.stringify(snapshot));
      this.storageHealthy = true;
    } catch {
      this.storageHealthy = false;
    }
  }

  update(change) {
    this.save({ ...this.state, ...change });
  }

  tick() {
    const now = this.now();
    if (this.pending && now >= this.pending.expires) this.pending = null;
    if (this.state.timer?.mode !== 'running' || now < this.state.timer.deadline) return null;
    this.update({ timer: { mode: 'elapsed' } });
    return { kind: 'timer.elapsed', text: 'Your timer is done.' };
  }

  current() {
    const current = this.recipes[this.state.recipe].steps[this.state.step];
    return this.state.done ? 'Recipe complete.' : 'Step ' + (this.state.step + 1) + '. ' + current[0] + '. ' + current[1];
  }

  execute(command, id) {
    this.tick();
    if (!requestId(id)) return this.apply(command);
    const before = this.state;
    const receipts = before.receipts ?? [];
    if (receipts.includes(id)) return { name: command.name, ok: true, duplicate: true, text: 'Already applied.' };
    this.inOperation = true;
    let result;
    try { result = this.apply(command); }
    finally { this.inOperation = false; }
    if (this.state === before) return result;
    this.save({ ...this.state, receipts: [...receipts, id].slice(-16) });
    return { ...result, durable: Boolean(this.storage && this.storageHealthy) };
  }

  apply(command) {
    const result = (text, ok = true) => ({ name: command.name, ok, text });
    const { timer, recipe, step, done } = this.state;
    if (command.name === 'confirm') {
      const pending = this.pending;
      this.pending = null;
      if (!pending) return result('There is nothing to confirm.', false);
      if (pending.name === 'setTimer') {
        this.update({ timer: { mode: 'running', deadline: this.now() + pending.seconds * 1000 } });
        return { ...result('Timer set for ' + pending.seconds + ' seconds.'), applied: pending.name };
      }
      this.update({ timer: null });
      return { ...result('Timer cancelled.'), applied: pending.name };
    }
    // Any new command invalidates an earlier unconfirmed mutation.
    this.pending = null;
    switch (command.name) {
      case 'select':
        if (!integer(command.recipe, 0, this.recipes.length - 1)) return result('Choose an available recipe.', false);
        this.update({ recipe: command.recipe, step: 0, done: false });
        return result(this.current());
      case 'next':
        if (done) return result(this.current(), false);
        if (step + 1 === this.recipes[recipe].steps.length) this.update({ done: true });
        else this.update({ step: step + 1 });
        return result(this.current());
      case 'previous':
        if (done) this.update({ done: false });
        else if (step > 0) this.update({ step: step - 1 });
        else return result('You are on the first step.', false);
        return result(this.current());
      case 'status':
      case 'repeat':
        return result(this.current());
      case 'safety':
        return result('CookMate cannot determine doneness or safety from a video. Check the recipe and use a suitable thermometer.', false);
      case 'lookup': {
        if (!this.retrieval) return result('Recipe lookup is disabled.', false);
        const match = lookupRecipe(this.recipes[recipe], recipe, this.state.preferences.servings, command);
        return match ? { ...result(match.text), ...match } : result('I could not find a match in the active recipe.', false);
      }
      case 'setTimer':
      case 'cancelTimer':
        if (command.name === 'setTimer' && !integer(command.seconds, 1, MAX_TIMER)) {
          return result('Include a duration below 24 hours, such as ten seconds.', false);
        }
        if (command.name === 'cancelTimer' && (!timer || timer.mode === 'elapsed')) return result('No active timer.', false);
        this.pending = { name: command.name, seconds: command.seconds, expires: this.now() + 15_000 };
        return { ...result(command.name === 'setTimer' ? 'Set a timer for ' + command.seconds + ' seconds? Say confirm or cancel.' : 'Cancel the timer? Say confirm or cancel.'), confirm: true };
      case 'pause':
        if (timer?.mode !== 'running') return result('No running timer.', false);
        this.update({ timer: { mode: 'paused', remaining: Math.max(1, timer.deadline - this.now()) } });
        return result('Timer paused.');
      case 'resume':
        if (timer?.mode !== 'paused') return result('No paused timer.', false);
        this.update({ timer: { mode: 'running', deadline: this.now() + timer.remaining } });
        return result('Timer resumed.');
      case 'decline':
        return result('Cancelled.');
      case 'interrupt':
        return result('Speech stopped.');
      case 'remember':
        if (!integer(command.servings, 1, 12)) return result('Choose from one to twelve servings.', false);
        if (!this.memory) return result('Preference memory is off.', false);
        this.update({ preferences: { servings: command.servings } });
        return result('I will remember ' + command.servings + ' servings.');
      case 'clearMemory':
        this.update({ preferences: { servings: 2 } });
        return result('Saved serving preference cleared.');
      default:
        return result('Try next step, repeat, set a timer for ten seconds, or what do you see.', false);
    }
  }
}
