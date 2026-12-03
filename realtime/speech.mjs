import { VoiceGate } from './vad.mjs';

let voskTask;
export function voiceModel() {
  voskTask ??= (async () => {
    if (!globalThis.Vosk) await new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = '/vendor/vosk/vosk.js';
      script.onload = resolve;
      script.onerror = () => { script.remove(); reject(new Error('Vosk browser library unavailable')); };
      document.head.append(script);
    });
    return new Promise((resolve, reject) => {
      const model = new globalThis.Vosk.Model(new URL('/vendor/vosk/english.tar.gz', location.href).href, -1);
      const timeout = setTimeout(() => finish(false), 90000);
      function finish(ok) {
        clearTimeout(timeout);
        if (ok) resolve(model);
        else {
          model.terminate();
          reject(new Error('Local Vosk model unavailable'));
        }
      }
      model.on('load', message => finish(message.result));
    });
  })().catch(error => {
    voskTask = undefined;
    throw error;
  });
  return voskTask;
}

export class SpeechInput {
  constructor({ model, rate, gate = new VoiceGate(), start = () => {}, partial = () => {},
    final = () => {}, error = () => {} }) {
    Object.assign(this, { model, rate, gate, start, partial, final, error });
    this.turns = new Set();
  }

  push(frame) {
    const update = this.gate.push(frame);
    if (!update) return;
    if (update.start) this.begin();
    const turn = this.current;
    if (!turn) return;
    for (const samples of update.audio) {
      turn.sent++;
      turn.rec.acceptWaveformFloat(samples, this.rate);
    }
    if (turn.sent - turn.received > 100) {
      this.release(turn);
      this.current = null;
      this.gate.reset();
      this.error();
      return;
    }
    if (update.end) this.flush();
  }

  begin() {
    if (this.turns.size >= 2) {
      this.error();
      return;
    }
    const rec = new this.model.KaldiRecognizer(this.rate);
    const turn = { rec, parts: [], sent: 0, received: 0, finishing: false };
    this.turns.add(turn);
    this.current = turn;
    this.start();
    rec.on('partialresult', ({ result }) => {
      turn.received++;
      if (this.current === turn) this.partial(result.partial || '');
    });
    rec.on('result', ({ result }) => {
      if (result.text) turn.parts.push(result.text);
      if (turn.received < turn.sent) {
        turn.received++;
        return;
      }
      if (turn.finishing && this.turns.has(turn)) {
        this.release(turn);
        this.final(turn.parts.join(' '));
      }
    });
  }

  flush() {
    const turn = this.current;
    if (!turn) return false;
    this.current = null;
    this.gate.reset();
    turn.finishing = true;
    turn.deadline = setTimeout(() => {
      this.release(turn);
      this.error();
    }, 4000);
    turn.rec.retrieveFinalResult();
    return true;
  }

  release(turn) {
    clearTimeout(turn.deadline);
    turn.rec.remove();
    this.turns.delete(turn);
  }

  close() {
    this.current = null;
    this.gate.reset();
    for (const turn of this.turns) this.release(turn);
  }
}

export async function attachMicrophone(context, stream, input) {
  await context.audioWorklet.addModule('/realtime/mic-worklet.mjs');
  const source = context.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(context, 'mic-frames', { outputChannelCount: [1] });
  node.port.onmessage = event => input.push(event.data);
  source.connect(node).connect(context.destination);
  return () => {
    node.port.onmessage = null;
    source.disconnect();
    node.disconnect();
    input.close();
  };
}

export class SpeechOutput {
  constructor({ context, piper, event = () => {} }) {
    Object.assign(this, { context, piper, event });
    this.nodes = new Set();
    this.turn = null;
  }

  stop(reason = 'requested') {
    if (!this.turn) return false;
    this.turn.abort();
    this.turn = null;
    globalThis.speechSynthesis?.cancel();
    for (const node of this.nodes) node.stop();
    this.nodes.clear();
    this.event('tts.interrupted', { reason });
    return true;
  }

  async speak(text) {
    this.stop('superseded');
    const turn = new AbortController();
    this.turn = turn;
    let first = false;
    const started = () => {
      if (this.turn !== turn || first) return;
      first = true;
      this.event('tts.first_audio', { engine: this.piper ? 'piper' : 'os' });
    };
    try {
      if (this.piper) await this.stream(text, turn.signal, started);
      else await this.systemVoice(text, turn.signal, started);
      if (this.turn === turn) this.event('tts.finished');
    } catch {
      if (this.turn === turn) {
        for (const node of this.nodes) node.stop();
        this.nodes.clear();
        this.event('tts.unavailable');
      }
    } finally {
      if (this.turn === turn) this.turn = null;
    }
  }

  systemVoice(text, signal, started) {
    return new Promise((resolve, reject) => {
      const engine = globalThis.speechSynthesis;
      const voice = engine?.getVoices().find(v => v.localService && v.lang.toLowerCase().startsWith('en'));
      if (!voice) return reject(new Error('Local browser voice unavailable'));
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = voice;
      const done = () => {
        signal.removeEventListener('abort', done);
        resolve();
      };
      utterance.onstart = started;
      utterance.onend = done;
      utterance.onerror = () => {
        signal.removeEventListener('abort', done);
        reject(new Error('Browser TTS failed'));
      };
      signal.addEventListener('abort', done, { once: true });
      engine.speak(utterance);
    });
  }

  async stream(text, signal, started) {
    const context = this.context;
    await context.resume();
    const response = await fetch('/api/tts', {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text })
    });
    const rate = Number(response.headers.get('x-sample-rate'));
    if (!response.ok || !response.body || rate < 8000 || rate > 48000) throw new Error('Piper unavailable');
    let leftover;
    let next = context.currentTime + 0.035;
    let last;
    let playback;
    for await (const incoming of response.body) {
      if (signal.aborted) return;
      let bytes = incoming;
      if (leftover !== undefined) {
        bytes = new Uint8Array(incoming.length + 1);
        bytes[0] = leftover;
        bytes.set(incoming, 1);
      }
      const length = bytes.length - (bytes.length % 2);
      leftover = bytes.length > length ? bytes[length] : undefined;
      if (!length) continue;
      const buffer = context.createBuffer(1, length / 2, rate);
      const data = buffer.getChannelData(0);
      const view = new DataView(bytes.buffer, bytes.byteOffset, length);
      for (let i = 0; i < data.length; i++) data[i] = view.getInt16(i * 2, true) / 32768;
      const node = context.createBufferSource();
      node.buffer = buffer;
      node.connect(context.destination);
      this.nodes.add(node);
      playback = new Promise(resolve => {
        node.onended = () => {
          this.nodes.delete(node);
          node.disconnect();
          resolve();
        };
      });
      const begin = Math.max(next, context.currentTime + 0.015);
      node.start(begin);
      if (!last) started();
      next = begin + buffer.duration;
      last = node;
    }
    if (!last || leftover !== undefined) throw new Error('Invalid PCM stream');
    await playback;
  }
}
