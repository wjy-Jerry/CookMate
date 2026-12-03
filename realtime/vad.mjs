export class VoiceGate {
  constructor({ enabled = true, onset = 0.015, release = 0.009,
    startFrames = 3, endFrames = 18, maxFrames = 600, preFrames = 10 } = {}) {
    Object.assign(this, { enabled, onset, release, startFrames, endFrames, maxFrames, preFrames });
    this.active = false;
    this.rise = 0;
    this.silence = 0;
    this.count = 0;
    this.pre = [];
  }

  push(samples) {
    let square = 0;
    for (const value of samples) square += value * value;
    const rms = Math.sqrt(square / samples.length);
    if (!this.active) {
      this.pre.push(samples);
      if (this.pre.length > this.preFrames) this.pre.shift();
      this.rise = rms >= this.onset ? this.rise + 1 : 0;
      if (this.enabled && this.rise < this.startFrames) return null;
      this.active = true;
      this.count = this.pre.length;
      const audio = this.pre;
      this.pre = [];
      return { start: true, audio };
    }
    this.count++;
    this.silence = rms < this.release ? this.silence + 1 : 0;
    const end = this.count >= this.maxFrames || (this.enabled && this.silence >= this.endFrames);
    if (end) this.reset();
    return { end, audio: [samples] };
  }

  reset() {
    this.active = false;
    this.rise = 0;
    this.silence = 0;
    this.count = 0;
    this.pre = [];
  }
}
