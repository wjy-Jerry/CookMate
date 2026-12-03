const common = new Set(['a', 'an', 'and', 'does', 'do', 'for', 'i', 'in', 'is', 'of', 'the', 'to', 'use', 'uses', 'with']);
const amount = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });

function terms(text) {
  return [...new Set((text.toLowerCase().match(/[a-z]+/g) ?? [])
    .filter(word => !common.has(word))
    .map(word => word.length > 3 ? word.replace(/s$/, '') : word))];
}

export function lookupRecipe(recipe, recipeIndex, servings, request) {
  const query = terms(request.query ?? '');
  if (!query.length) return null;
  const ingredient = request.topic === 'amount';
  const content = ingredient ? recipe.ingredients : recipe.steps;
  if (!Array.isArray(content)) return null;
  const matches = content.map((entry, index) => {
    const text = ingredient ? entry[0] : entry[0] + ' ' + entry[1];
    const words = new Set(terms(text));
    return { entry, index, matches: query.filter(word => words.has(word)).length };
  }).filter(candidate => candidate.matches === query.length);
  if (!matches.length) return null;
  const candidates = matches.slice(0, ingredient ? 1 : 3);
  const sources = candidates.map(({ index }) => ({
    recipe: recipeIndex, kind: ingredient ? 'ingredient' : 'step', number: index + 1
  }));
  if (ingredient) {
    const [name, base, unit] = candidates[0].entry;
    const quantity = base * servings / 2;
    return { text: name + ': ' + amount.format(quantity) + ' ' + unit + ' for ' + servings + ' serving' +
      (servings === 1 ? '.' : 's.'), sources, quantity, unit };
  }
  return { text: candidates.map(({ index, entry }) => 'Step ' + (index + 1) + '. ' + entry[0] + '.').join(' '), sources };
}
