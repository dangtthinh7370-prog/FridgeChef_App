import { ingredientKey } from '../../supabase/functions/_shared/ingredients.js';

// Use the current fridge, even when the suggestion was saved before a stock change.
export function matchingIngredients(recipe, foods) {
  const keys = new Set(
    foods.filter((f) => f.status !== 'expired').map((f) => ingredientKey(f.name)),
  );
  const matches = new Map();
  for (const { name } of recipe.ingredients) {
    const key = ingredientKey(name);
    if (keys.has(key)) matches.set(key, name);
  }
  return [...matches.values()];
}

const unitLabels = new Map([
  ['tbsp', 'muỗng canh'],
  ['tablespoon', 'muỗng canh'],
  ['tablespoons', 'muỗng canh'],
  ['tsp', 'muỗng cà phê'],
  ['teaspoon', 'muỗng cà phê'],
  ['teaspoons', 'muỗng cà phê'],
  ['cup', 'cốc'],
  ['cups', 'cốc'],
  ['cloves minced', 'tép băm nhỏ'],
  ['large', 'cỡ lớn'],
  ['sliced', '(thái lát)'],
]);

// The shopping and stock records retain the original quantities and units.
export function displayAmount(quantity, unit) {
  const label = unitLabels.get(String(unit).toLowerCase()) || unit || '';
  const value = String(quantity).replace(/^(\d+)\.([0-9]+)$/, (_, whole, digits) => {
    if (digits === '666667' || digits === '333333') {
      return (whole === '0' ? '' : whole + ' ') + (digits === '666667' ? '2/3' : '1/3');
    }
    return whole + ',' + digits;
  });
  return (value + ' ' + label).trim();
}

export function ingredientAmount(item) {
  const match = item.measure?.trim().match(/^(\d+(?:[./]\d+)?) +([a-z ]+)$/i);
  if (match && ingredientKey(item.name) === ingredientKey('Trứng gà') && /^large$/i.test(match[2]))
    return match[1] + ' quả lớn';
  if (match) return displayAmount(match[1], match[2]);
  return (
    item.measure ||
    (item.quantity == null ? 'Chưa ghi lượng' : displayAmount(item.quantity, item.unit))
  );
}

export function selectedGuide(recipe) {
  return {
    recipeId: recipe.id,
    title: recipe.title,
    origin: recipe.area,
    ingredients: recipe.ingredients.map((i) => i.name + ' · ' + ingredientAmount(i)),
    steps: recipe.steps.map((s) => s.desc),
    sources: [{ title: recipe.source.provider, url: recipe.source.url }],
  };
}
