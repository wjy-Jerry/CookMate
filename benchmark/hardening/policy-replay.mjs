import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { VisionLoop } from '../../realtime/perception.mjs';
import { MODES } from '../../realtime/vision-policy.mjs';

const [resultsPath, thumbnailsPath, selectionPath, output] = process.argv.slice(2);
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const [report, thumbnails, selection] = await Promise.all([resultsPath, thumbnailsPath, selectionPath].map(json));
const result = report.results.find(row => row.model === selection.recommended.model);
assert.ok(result);
const modes = [];
for (const mode of MODES) {
  let now = 0;
  let requests = 0;
  let tokens = 0;
  let simulatedBusyUntil = 0;
  let droppedBusy = 0;
  const rows = [];
  const policy = new VisionLoop({ mode, now: () => now, cooldown: 1100, refresh: 5000,
    classify: async row => {
      requests++;
      tokens += row.inputTokens + row.outputTokens;
      simulatedBusyUntil = now + row.wallMs;
      return { label: row.label, score: row.score };
    } });
  for (const row of result.rows) {
    const texture = Uint8Array.from(Buffer.from(thumbnails[row.id], 'base64'));
    let event = null;
    let eventAt = null;
    let anyOutput = false;
    let firstLabel = null;
    const start = now;
    for (let repeat = 0; repeat < 8; repeat++, now += 500) {
      if (now < simulatedBusyUntil) { droppedBusy++; continue; }
      const response = await policy.submit({ sample: texture, image: () => row });
      if (response.label) {
        anyOutput = true;
        firstLabel ??= response.label;
      }
      if (response.kind === 'vision.changed' && event === null) {
        event = response.label;
        eventAt = now - start + row.wallMs;
      }
    }
    rows.push({ id: row.id, firstLabel, anyOutput, event, eventAt,
      eventCorrect: event !== null && row.accepted.includes(event) });
  }
  const times = rows.filter(row => row.eventCorrect).map(row => row.eventAt).sort((a, b) => a - b);
  modes.push({ mode, frames: rows.length * 8, requests, tokens, droppedBusy, scenes: rows.length,
    outputScenes: rows.filter(row => row.anyOutput).length, events: rows.filter(row => row.event !== null).length,
    correctEvents: times.length, correctEventP50Ms: times.length ? times[Math.ceil(times.length / 2) - 1] : null, rows });
}
await writeFile(output, JSON.stringify({ model: result.model, input: 'real photographs with scripted scene order and fixed timing',
  framePeriodMs: 500, sceneFrames: 8, baseCooldownMs: 1100, refreshMs: 5000, modes }, null, 2) + '\n');
console.log(modes.map(({ rows, ...mode }) => mode));
