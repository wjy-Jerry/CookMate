import { readFile, writeFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { CookingAgent, intent } from '../../realtime/agent.mjs';

const recipes = runInNewContext(await readFile(new URL('../../recipes.js', import.meta.url), 'utf8') + '\nrecipes');
const cases = [
  [0, 'how much garlic', 'quantity', 3], [0, 'how much olive oil', 'quantity', 2],
  [0, 'how much chicken breast', 'quantity', 400], [0, 'how much lemon', 'quantity', 1],
  [0, 'which step mentions mince', 'step', 1], [0, 'which step mentions garlic', 'step', 3],
  [0, 'which step mentions golden', 'step', 4], [0, 'which step mentions simmer', 'step', 5],
  [1, 'how much parmesan', 'quantity', 20], [1, 'how much pasta', 'quantity', 180],
  [1, 'how much cream', 'quantity', 60], [1, 'how much basil pesto', 'quantity', 3],
  [1, 'which step mentions salted water', 'step', 1], [1, 'which step mentions skillet', 'step', 3],
  [1, 'which step mentions reserve', 'step', 5], [1, 'which step mentions bowls', 'step', 6]
];
const rows = [];
for (const enabled of [false, true]) {
  for (const [recipe, query, kind, expected] of cases) {
    const agent = new CookingAgent({ recipes, retrieval: enabled });
    agent.execute({ name: 'select', recipe });
    const start = performance.now();
    const result = agent.execute(intent(query));
    const actual = kind === 'quantity' ? result.quantity ?? null
      : result.sources?.map(source => source.number) ?? [];
    rows.push({ experiment: 'retrieval', enabled, query, recipe, kind, expected, actual,
      passed: kind === 'quantity' ? actual === expected : actual.includes(expected), ms: performance.now() - start });
  }
  for (const [recipe, ingredient, base] of [[0, 'garlic', 3], [0, 'lemon', 1], [1, 'pasta', 180], [1, 'cream', 60]]) {
    for (const servings of [3, 5]) {
      const saved = new Map();
      const storage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
      const options = { recipes, storage, memory: enabled };
      const first = new CookingAgent(options);
      first.execute({ name: 'select', recipe });
      first.execute({ name: 'remember', servings });
      const restored = new CookingAgent(options);
      const result = restored.execute(intent('how much ' + ingredient));
      rows.push({ experiment: 'memory', enabled, servings, recipe, ingredient, expected: base * servings / 2,
        actual: result.quantity, passed: result.quantity === base * servings / 2 });
    }
  }
}
const summary = ['retrieval', 'memory'].flatMap(experiment => [false, true].map(enabled => {
  const cases = rows.filter(row => row.experiment === experiment && row.enabled === enabled);
  return { experiment, enabled, n: cases.length, correct: cases.filter(row => row.passed).length };
}));
const out = process.argv[2] || 'runtime-ablation.json';
await writeFile(out, JSON.stringify({ summary, rows }, null, 2) + '\n');
console.log(summary);
