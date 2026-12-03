import contract from './vision-contract.json' with { type: 'json' };
import { SamplingPolicy, SceneState } from './vision-policy.mjs';

export const LABELS = contract.labels;
export const VISION_PROMPT = contract.prompt;

export function modelLabel(content) {
  if (typeof content !== 'string') throw new TypeError('Model response has no text');
  const label = content.trim().toLowerCase().replace(/^(?:an?|the) /, '').replace(/[.!]+$/, '');
  return LABELS.includes(label) ? label : 'unclear';
}

export function difference(current, previous) {
  if (!previous || current.length !== previous.length) return 1;
  let total = 0;
  for (let i = 0; i < current.length; i++) total += Math.abs(current[i] - previous[i]);
  return total / (current.length * 255);
}

export function hasSceneDetail(rgb) {
  const low = [255, 255, 255];
  const high = [0, 0, 0];
  for (let i = 0; i < rgb.length; i++) {
    const channel = i % 3;
    low[channel] = Math.min(low[channel], rgb[i]);
    high[channel] = Math.max(high[channel], rgb[i]);
  }
  return high.some((value, channel) => value - low[channel] >= 10);
}

export function readFrame(video, fullCanvas, smallCanvas) {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;
  const scale = Math.min(1, 512 / Math.max(video.videoWidth, video.videoHeight));
  const width = Math.max(1, Math.round(video.videoWidth * scale));
  const height = Math.max(1, Math.round(video.videoHeight * scale));
  if (fullCanvas.width !== width || fullCanvas.height !== height) {
    fullCanvas.width = width;
    fullCanvas.height = height;
  }
  fullCanvas.getContext('2d').drawImage(video, 0, 0, width, height);
  const small = smallCanvas.getContext('2d', { willReadFrequently: true });
  small.drawImage(fullCanvas, 0, 0, smallCanvas.width, smallCanvas.height);
  const rgba = small.getImageData(0, 0, smallCanvas.width, smallCanvas.height).data;
  const sample = new Uint8Array(rgba.length / 4 * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) sample.set(rgba.subarray(i, i + 3), j);
  return { sample, hasDetail: hasSceneDetail(sample), image: () => fullCanvas.toDataURL('image/jpeg', 0.78).split(',')[1] };
}

export class VisionLoop {
  constructor({ classify, now = () => performance.now(), cooldown = 3000, threshold = 0.06,
    refresh = 15000, trigger = true, mode = trigger ? 'scene' : 'fixed', minimumScore = 0.45 }) {
    Object.assign(this, { classify, now });
    this.policy = new SamplingPolicy({ mode, cooldown, refresh, threshold });
    this.scene = new SceneState({ minimumScore });
    this.reset();
  }

  reset() {
    this.epoch = (this.epoch ?? 0) + 1;
    this.controller?.abort();
    this.controller = null;
    this.sample = null;
    this.previous = null;
    this.policy.reset();
    this.scene.clear();
  }

  async submit(frame, { manual = false, traceId } = {}) {
    const now = this.now();
    if (this.controller) return { kind: 'vision.busy' };
    this.scene.expire(now);
    const motion = difference(frame.sample, this.previous);
    this.previous = frame.sample;
    if (!this.policy.due(now, { manual, difference: difference(frame.sample, this.sample),
      consecutiveDifference: motion, pending: this.scene.pending })) {
      return { kind: 'vision.skipped' };
    }
    if (frame.hasDetail === false) {
      this.sample = frame.sample;
      this.scene.clear();
      return { kind: 'vision.blank', label: 'unclear', ms: this.now() - now };
    }
    const epoch = this.epoch;
    const controller = new AbortController();
    this.controller = controller;
    try {
      const observation = await this.classify(frame.image(), controller.signal, { traceId });
      if (this.epoch !== epoch) return { kind: 'vision.stale' };
      this.sample = frame.sample;
      const label = observation.label;
      if (!LABELS.includes(label)) throw new Error('Invalid vision label');
      return { ...observation, ...this.scene.observe(observation, this.now()), ms: this.now() - now };
    } catch {
      if (this.epoch !== epoch) return { kind: 'vision.stale' };
      return { kind: 'vision.unavailable', ms: this.now() - now };
    } finally {
      if (this.controller === controller) this.controller = null;
    }
  }
}

export async function classifyFrame(image, signal, { fetcher = fetch, retryDelay = 180, traceId = crypto.randomUUID() } = {}) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(32000)]);
  const headers = { 'Content-Type': 'application/json', 'X-CookMate-Trace-ID': traceId };
  for (let attempt = 1; attempt <= 2; attempt++) {
    let response;
    try {
      response = await fetcher('/api/vision', { method: 'POST', headers, body: JSON.stringify({ image }), signal: deadline });
    } catch (error) {
      if (deadline.aborted || attempt === 2) throw error;
    }
    if (response?.ok) return { ...await response.json(), traceId, attempts: attempt };
    if (attempt === 2 || (response && ![429, 502, 503, 504].includes(response.status))) {
      throw new Error('Vision service unavailable');
    }
    await new Promise(resolve => setTimeout(resolve, retryDelay));
    deadline.throwIfAborted();
  }
}
