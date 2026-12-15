export const normalizeName = (value) =>
  String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .trim()
    .replace(/\s+/g, ' ');
// Only map names with the same meaning. Preparation, cuts and package sizes stay explicit.
const ingredientAliases = new Map(
  [
    ['tỏi', 'garlic'],
    ['thịt gà', 'gà', 'chicken'],
    ['thịt bò', 'beef'],
    ['thịt heo', 'thịt lợn', 'pork'],
    ['sữa tươi', 'milk'],
    ['gạo', 'rice'],
    ['bún gạo', 'rice noodles'],
    ['đậu phụ', 'đậu hũ', 'tofu'],
    ['tôm', 'shrimp', 'shrimps', 'prawn', 'prawns'],
    ['cá hồi', 'salmon'],
    ['cá ngừ', 'tuna'],
    ['nấm', 'mushroom', 'mushrooms'],
    ['hành lá', 'spring onions', 'spring onion', 'scallions'],
    ['gừng', 'ginger'],
    ['ớt', 'chili', 'chilli'],
    ['đường', 'sugar'],
    ['nước tương', 'xì dầu', 'soy sauce'],
    ['bột mì', 'flour'],
    ['bánh mì', 'bread'],
    ['hành tây', 'onion', 'onions'],
    ['cà chua', 'tomato', 'tomatoes'],
    ['khoai tây', 'potato', 'potatoes'],
    ['cà rốt', 'carrot', 'carrots'],
    ['dưa leo', 'dưa chuột', 'cucumber'],
    ['bông cải xanh', 'súp lơ xanh', 'broccoli'],
    ['bắp cải', 'cabbage'],
    ['rau bina', 'rau chân vịt', 'spinach'],
    ['nấm nút', 'nấm mỡ', 'button mushrooms'],
    ['ức gà', 'chicken breast', 'chicken breasts'],
    ['đùi gà', 'chicken thigh', 'chicken thighs'],
    ['thịt bò xay', 'ground beef', 'minced beef'],
    ['trứng gà', 'trứng', 'egg', 'eggs'],
    ['bơ lạt', 'bơ nhạt', 'unsalted butter'],
    ['dầu ô liu', 'olive oil'],
    ['muối', 'salt'],
    ['tiêu đen', 'black pepper'],
    ['nước mắm', 'fish sauce'],
    ['dầu mè', 'sesame oil', 'sesame seed oil'],
    ['dầu hạt cải', 'canola oil'],
    ['gừng xay', 'ground ginger'],
    ['đậu Hà Lan', 'peas'],
    ['gạo lài', 'jasmine rice'],
    ['ngũ vị hương', 'chinese five spice powder'],
    ['hành tây tím', 'red onions', 'red onion'],
    ['đậu phộng', 'lạc', 'peanuts'],
    ['bạc hà', 'mint'],
    ['củ cải', 'radish'],
    ['ớt đỏ', 'red chilli', 'red chili'],
    ['chanh xanh', 'lime'],
  ].flatMap(([name, ...aliases]) =>
    [name, ...aliases].map((alias) => [normalizeName(alias), name]),
  ),
);

export const ingredientKey = (name) => {
  const key = normalizeName(name);
  return normalizeName(ingredientAliases.get(key) || key);
};

// Count distinct matches, not repeated lines or multiple lots of the same food.
export function stockMatcher(foods) {
  const keys = new Set(foods.map((food) => ingredientKey(food.name)).filter(Boolean));
  return (recipe) =>
    new Set(recipe.ingredients.map((i) => ingredientKey(i.name)).filter((k) => keys.has(k))).size;
}

// Keep the source identity for known ingredients, even if a translation names a different cut.
// Amounts are rendered separately from the name by both the guide and the shopping list.
export function localizedIngredient(source, translation) {
  const canonical = ingredientAliases.get(normalizeName(source));
  if (canonical) return canonical[0].toUpperCase() + canonical.slice(1);
  const name = typeof translation === 'string' ? translation.trim() : '';
  if (
    !name ||
    name.length > 100 ||
    /[\d¼½¾⅓⅔]/u.test(name) ||
    ingredientAliases.has(normalizeName(name))
  )
    return source;
  return name;
}

// Send the same ingredient names the client will display to the model.
export function recipeContext(recipe) {
  if (!Array.isArray(recipe?.ingredients)) return recipe;
  return {
    ...recipe,
    ingredients: recipe.ingredients.map((item) => ({
      ...item,
      name: localizedIngredient(item.name),
    })),
  };
}

// Size and preparation adjectives are not shopping units, even on older cached records.
export function isMeasureDescription(unit) {
  return /^(?:large|medium|small|big|sliced|chopped|diced|minced|crushed|grated|peeled|finely|fresh|whole|beaten|shredded|ripe|boneless|dried|halved|thinly)$/i.test(
    String(unit || '').trim(),
  );
}
