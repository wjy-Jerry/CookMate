export const LABELS = ['chicken', 'garlic', 'pasta', 'tomato', 'knife', 'pan', 'bowl', 'lemon', 'other', 'unclear'];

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
    refresh = 15000, trigger = true }) {
    Object.assign(this, { classify, now, cooldown, threshold, refresh, trigger });
    this.reset();
  }

  reset() {
    this.epoch = (this.epoch ?? 0) + 1;
    this.controller?.abort();
    this.controller = null;
    this.sample = null;
    this.last = -Infinity;
    this.label = null;
    this.candidate = null;
  }

  async submit(frame, { manual = false } = {}) {
    const now = this.now();
    if (this.controller) return { kind: 'vision.busy' };
    if (!manual && (now - this.last < this.cooldown ||
        (this.trigger && this.sample && this.candidate === this.label && now - this.last < this.refresh &&
          difference(frame.sample, this.sample) < this.threshold))) {
      return { kind: 'vision.skipped' };
    }
    this.last = now;
    if (frame.hasDetail === false) {
      this.sample = frame.sample;
      this.candidate = this.label = null;
      return { kind: 'vision.blank', label: 'unclear', ms: this.now() - now };
    }
    const epoch = this.epoch;
    const controller = new AbortController();
    this.controller = controller;
    try {
      const observation = await this.classify(frame.image(), controller.signal);
      if (this.epoch !== epoch) return { kind: 'vision.stale' };
      this.sample = frame.sample;
      const label = observation.label;
      if (!LABELS.includes(label)) throw new Error('Invalid vision label');
      const recognized = label !== 'other' && label !== 'unclear';
      const changed = recognized && label !== this.label && label === this.candidate;
      this.candidate = recognized ? label : null;
      if (changed) this.label = label;
      if (!recognized) this.label = null;
      return { kind: changed ? 'vision.changed' : 'vision.observed', ...observation, ms: this.now() - now };
    } catch {
      if (this.epoch !== epoch) return { kind: 'vision.stale' };
      return { kind: 'vision.unavailable', ms: this.now() - now };
    } finally {
      if (this.controller === controller) this.controller = null;
    }
  }
}

export async function classifyFrame(image, signal) {
  const response = await fetch('/api/vision', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image }), signal
  });
  if (!response.ok) throw new Error('Vision service unavailable');
  return response.json();
}
