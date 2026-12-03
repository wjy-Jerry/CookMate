export const MODES = ['fixed', 'scene', 'semantic', 'adaptive'];

export class SamplingPolicy {
  constructor({ mode = 'scene', cooldown = 3000, refresh = 15000, threshold = 0.06 } = {}) {
    if (!MODES.includes(mode)) throw new Error('Unknown vision policy');
    Object.assign(this, { mode, cooldown, refresh, threshold });
    this.reset();
  }

  reset() {
    this.last = -Infinity;
    this.motion = 0;
  }

  due(now, { manual, difference, consecutiveDifference, pending }) {
    this.motion = 0.65 * this.motion + 0.35 * consecutiveDifference;
    const elapsed = now - this.last;
    if (!manual) {
      const changed = difference >= this.threshold;
      if (this.mode === 'adaptive') {
        const busyScene = this.motion > this.threshold / 2 || changed || pending;
        const interval = busyScene ? this.cooldown / 2 : this.refresh;
        if (elapsed < interval) return false;
      } else {
        const interval = this.mode === 'semantic' && !pending ? this.cooldown * 2 : this.cooldown;
        if (elapsed < interval) return false;
        if (this.mode === 'scene' && !changed && !pending && elapsed < this.refresh) return false;
      }
    }
    this.last = now;
    return true;
  }
}

export class SceneState {
  constructor({ ttl = 18000, minimumScore = 0.45 } = {}) {
    Object.assign(this, { ttl, minimumScore });
    this.clear();
  }

  clear() {
    this.label = null;
    this.candidate = null;
    this.validatedAt = -Infinity;
    this.misses = 0;
  }

  expire(now) {
    if (now - this.validatedAt >= this.ttl) this.label = null;
  }

  get pending() {
    return this.candidate !== null && this.candidate !== this.label;
  }

  observe(observation, now) {
    this.expire(now);
    const score = observation.score;
    const uncertain = score !== null && score !== undefined && score < this.minimumScore;
    const label = uncertain ? 'unclear' : observation.label;
    if (['other', 'unclear'].includes(label)) {
      this.candidate = null;
      this.misses++;
      if (this.misses >= 2) this.label = null;
      return { label, kind: uncertain ? 'vision.uncertain' : 'vision.observed', stable: this.label };
    }
    this.misses = 0;
    const corroborated = label === this.candidate;
    const changed = corroborated && label !== this.label;
    if (corroborated) {
      this.label = label;
      this.validatedAt = now;
    }
    this.candidate = label;
    return { label, kind: changed ? 'vision.changed' : 'vision.observed', stable: this.label };
  }
}
