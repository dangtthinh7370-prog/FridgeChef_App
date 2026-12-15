const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const babel = require('@babel/core');
const load = require('./load-source.cjs');
const { normalizeMeal } = load('supabase/functions/_shared/mealdb.js');
const meal = {
  idMeal: '52772',
  strMeal: 'Chicken with rice',
  strInstructions: 'Cook chicken completely.\nServe with rice.',
  strIngredient1: 'Chicken',
  strMeasure1: '500 g',
  strIngredient2: 'Rice',
  strMeasure2: 'to taste',
  strArea: 'Japanese',
  strCategory: 'Chicken',
  strSource: 'https://example.com/chicken',
};
const recipe = normalizeMeal(meal);
const source = fs.readFileSync('supabase/functions/ai-chef/index.ts', 'utf8');
const { code } = babel.transformSync(source, {
  filename: 'index.ts',
  configFile: false,
  babelrc: false,
  plugins: ['@babel/plugin-transform-typescript', '@babel/plugin-transform-modules-commonjs'],
});
function fixture(options = {}) {
  let handler,
    fetches = 0,
    claims = 0;
  const writes = [];
  const makeQuery = (table) => {
    const q = {
      maybeSingle: async () => ({
        data: {
          display_name: 'Thái',
          food_likes: 'Thích vị cay',
          food_limits: 'Giảm ngọt',
          food_dislikes: 'Không ăn cá',
        },
        error: null,
      }),
      select() {
        return q;
      },
      eq() {
        return q;
      },
      gte() {
        return q;
      },
      order() {
        return q;
      },
      limit: async () => ({
        data:
          table === 'recipe_catalog'
            ? options.noCatalog
              ? []
              : [{ id: recipe.id, recipe }]
            : options.empty
              ? []
              : [{ name: 'Thịt gà', quantity: 500, unit: 'g', expiresAt: '2099-01-01' }],
        error: null,
      }),
    };
    return q;
  };
  const client = {
    auth: {
      getUser: async () => ({
        data: { user: options.unauthorized ? null : { id: 'user-a' } },
        error: options.unauthorized ? new Error('bad token') : null,
      }),
    },
    rpc: async () => {
      claims++;
      return { data: options.allowed !== false, error: null };
    },
    from: makeQuery,
  };
  const admin = {
    from: (table) => ({
      upsert: async (value) => {
        writes.push({ table, value });
        return { error: options.saveError ? new Error('database unavailable') : null };
      },
    }),
  };
  const env = {
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_ANON_KEY: 'public',
    SUPABASE_SERVICE_ROLE_KEY: 'service',
    GEMINI_API_KEY: options.noKey ? '' : 'gemini-server-secret',
    THEMEALDB_API_KEY: 'education-key',
  };
  const mockFetch = async (url, request) => {
    fetches++;
    if (options.timeoutFirst && fetches === 1) {
      options.oldSignal = request.signal;
      throw new Error('Timeout');
    }
    if (options.timeoutFirst) assert.notEqual(options.oldSignal, request.signal);
    if (options.transientError && fetches === 2)
      assert.match(String(url), /gemini-3\.5-flash-lite/);
    if (options.transientError && fetches === 1)
      return Response.json({ error: { status: 'UNAVAILABLE' } }, { status: 503 });
    if (options.sourceUnavailable && url.startsWith('https://www.themealdb.com/api/'))
      return Response.json({}, { status: 503 });
    if (url.startsWith('https://www.themealdb.com/api/'))
      return new Response(JSON.stringify({ meals: options.noSource ? null : [meal] }), {
        status: 200,
      });
    assert.match(
      url,
      /^https:\/\/generativelanguage.googleapis.com\/v1beta\/models\/gemini-3\.(?:1|5)-flash-lite:generateContent$/,
    );
    assert.equal(request.headers['x-goog-api-key'], 'gemini-server-secret');
    const body = JSON.parse(request.body);
    const prompt = JSON.parse(body.contents[0].parts[0].text);
    if (Array.isArray(prompt)) {
      assert.deepEqual(prompt, [recipe.steps[0].desc]);
      const steps = [options.repairFails ? 'Nấu trong 3 phút.' : 'Nấu gà chín hoàn toàn.'];
      return Response.json({
        candidates: [
          { finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ steps }) }] } },
        ],
      });
    }
    assert.equal(prompt.displayName, 'Thái');
    assert.deepEqual(prompt.foodPreferences, {
      likes: 'Thích vị cay',
      limits: 'Giảm ngọt',
      dislikes: 'Không ăn cá',
    });
    assert.equal(prompt.user_id, undefined);
    assert.equal(prompt.email, undefined);
    assert.match(body.contents[0].parts[0].text, /themealdb-52772/);
    assert.doesNotMatch(url, /gemini-server-secret/);
    const selection = {
      id: options.invented ? 'themealdb-999999' : recipe.id,
      reason: 'Có thịt gà, cần chuẩn bị thêm gạo.',
      titleVi: 'Gà cùng cơm',
      ingredientsVi: options.badTranslation ? ['Một nguyên liệu khác'] : ['Thịt gà', 'Gạo'],
      stepsVi: [options.drift ? 'Nấu trong 2 giờ.' : 'Nấu gà chín hoàn toàn.', 'Ăn cùng cơm.'],
    };
    if (options.brokenJson)
      return Response.json({
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{"selections":' }] } }],
      });
    return new Response(
      JSON.stringify(
        options.providerError
          ? { error: { message: 'secret provider detail' } }
          : {
              candidates: [
                {
                  finishReason: 'STOP',
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          message: 'Bạn muốn đổi khẩu vị không?',
                          selections: options.noMatch ? [] : [selection],
                        }),
                      },
                    ],
                  },
                },
              ],
            },
      ),
      { status: options.providerError ? 429 : 200 },
    );
  };
  const deno = {
    env: { get: (key) => env[key] },
    serve: (fn) => {
      handler = fn;
    },
  };
  new Function('require', 'exports', 'Deno', 'fetch', code)(
    (request) =>
      request.includes('ingredients.js')
        ? load('supabase/functions/_shared/ingredients.js')
        : request.includes('mealdb.js')
          ? load('supabase/functions/_shared/mealdb.js')
          : request.includes('chat.js')
            ? load('supabase/functions/_shared/chat.js')
            : { createClient: (_url, key) => (key === 'service' ? admin : client) },
    {},
    deno,
    mockFetch,
  );
  const request = (body = { servings: 2, preference: '' }) =>
    handler(
      new Request('https://example.supabase.co/functions/v1/ai-chef', {
        method: 'POST',
        headers: { Authorization: 'Bearer user-token', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    );
  return { request, writes, stats: () => ({ fetches, claims }) };
}
test('Gemini endpoint authenticates before source or provider', async () => {
  const f = fixture({ unauthorized: true });
  assert.equal((await f.request()).status, 401);
  assert.deepEqual(f.stats(), { fetches: 0, claims: 0 });
});
test('Gemini endpoint falls back without a Gemini key and validates payload before calling Gemini', async () => {
  const missing = fixture({ noKey: true });
  assert.equal((await (await missing.request()).json()).mode, 'catalog');
  assert.equal(missing.stats().fetches, 0);
  const invalid = fixture();
  assert.equal((await invalid.request({ servings: 99 })).status, 400);
  assert.equal(invalid.stats().claims, 0);
});
test('Gemini endpoint requires non-expired inventory', async () => {
  const empty = fixture({ empty: true });
  assert.equal((await empty.request()).status, 400);
  assert.equal(empty.stats().fetches, 0);
});
test('Gemini selects real source IDs, preserves measurements and saves to Supabase', async () => {
  const f = fixture();
  const r = await f.request();
  assert.equal(r.status, 200);
  const data = await r.json();
  assert.equal(data.recipes[0].source.url, 'https://www.themealdb.com/meal/52772');
  assert.equal(data.recipes[0].ingredients[0].quantity, 500);
  assert.equal(data.recipes[0].ingredients[1].quantity, null);
  assert.equal(data.recipes[0].servings, null);
  assert.equal(f.writes[0].table, 'recipe_suggestions');
  assert.equal(f.writes[0].value[0].user_id, 'user-a');
});
test('Gemini cannot introduce an unknown source ID or change ingredient count', async () => {
  for (const options of [{ invented: true }, { badTranslation: true }]) {
    const f = fixture(options);
    const response = await f.request();
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.mode, 'catalog');
    assert.deepEqual(data.recipes, [recipe]);
    assert.equal(f.writes.length, 0);
  }
});
test('catalog action fetches official API and stores canonical source before responding', async () => {
  const f = fixture({ noKey: true });
  const r = await f.request({ action: 'catalog', query: 'chicken' });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).imported, 1);
  assert.equal(f.writes[0].table, 'recipe_catalog');
  assert.equal(f.writes[0].value[0].source_payload.idMeal, '52772');
  assert.equal(f.stats().fetches, 1);
});
test('no-match stays empty and Gemini failure uses only sourced recipes', async () => {
  const empty = fixture({ noMatch: true });
  assert.deepEqual((await (await empty.request()).json()).recipes, []);
  assert.equal(empty.writes.length, 0);
  const failed = fixture({ providerError: true });
  const r = await failed.request();
  assert.equal(r.status, 200);
  const fallback = await r.json();
  assert.equal(fallback.mode, 'catalog');
  assert.equal(fallback.recipes[0].id, recipe.id);
  assert.match(fallback.message, /Gemini chưa trả lời/);
  assert.doesNotMatch(fallback.message, /secret provider/);
  assert.equal(failed.writes.length, 0);
});

test('recommendation retries a transient Gemini failure once', async () => {
  const f = fixture({ transientError: true });
  assert.equal((await f.request()).status, 200);
  assert.deepEqual(f.stats(), { fetches: 2, claims: 0 });
});

test('no matching recipe returns the generated conversation message', async () => {
  const f = fixture({ noMatch: true });
  const response = await f.request();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { recipes: [], message: 'Bạn muốn đổi khẩu vị không?' });
});

test('recommendations still reach Gemini after ten requests from the same account', async () => {
  const f = fixture({ allowed: false });
  for (let n = 0; n < 11; n++) assert.equal((await f.request()).status, 200);
  assert.deepEqual(f.stats(), { fetches: 11, claims: 0 });
});

test('catalog search serves matching cached recipes when the external source is unavailable', async () => {
  const f = fixture({ sourceUnavailable: true });
  const response = await f.request({ action: 'catalog', query: 'chicken' });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.mode, 'catalog');
  assert.equal(result.recipes[0].source.id, recipe.source.id);
  assert.equal(f.writes.length, 0);
});

test('recommendations use a fresh signal on network failure and save only the successful retry', async () => {
  const f = fixture({ timeoutFirst: true });
  const data = await (await f.request()).json();
  assert.equal(data.recipes[0].title, 'Gà cùng cơm');
  assert.equal(f.stats().fetches, 2);
  assert.equal(f.writes.length, 1);
});
test('malformed recommendation JSON returns the sourced match without storing an AI selection', async () => {
  const f = fixture({ brokenJson: true });
  const data = await (await f.request()).json();
  assert.equal(data.mode, 'catalog');
  assert.deepEqual(data.recipes, [recipe]);
  assert.equal(f.writes.length, 0);
});
test('repair only the step with invented numbers, preserving the original if repair fails', async () => {
  for (const repairFails of [false, true]) {
    const f = fixture({ drift: true, repairFails });
    const data = await (await f.request()).json();
    assert.equal(f.stats().fetches, 2);
    assert.equal(data.mode, undefined);
    const steps = data.recipes[0].steps;
    assert.equal(steps[0].desc, repairFails ? recipe.steps[0].desc : 'Nấu gà chín hoàn toàn.');
    assert.equal(steps[1].desc, 'Ăn cùng cơm.');
    assert.deepEqual(f.writes[0].value[0].recipe.steps, steps);
    assert.equal(recipe.steps[0].desc, 'Cook chicken completely.');
  }
});

test('translation preserves cooking numbers and removes duplicate step labels', () => {
  const { localizeSelection } = load('supabase/functions/_shared/mealdb.js');
  const original = normalizeMeal({ ...meal, strInstructions: 'STEP 1\nCook for 12 minutes.' });
  assert.equal(original.steps.length, 1);
  const selection = {
    id: original.id,
    reason: 'Có gà',
    titleVi: 'Cơm gà',
    ingredientsVi: ['Gà', 'Gạo'],
    stepsVi: ['Bước 1: Nấu trong 12 phút.'],
  };
  assert.equal(localizeSelection(original, selection).steps[0].desc, 'Nấu trong 12 phút.');
  assert.throws(() =>
    localizeSelection(original, { ...selection, stepsVi: ['Nấu trong 2 phút.'] }),
  );
});

test('live chicken fried rice regression preserves cuts, separates measures and avoids shopping for adjectives', () => {
  const { localizeSelection } = load('supabase/functions/_shared/mealdb.js');
  const { validateRecipe, planRecipe, planShopping } = load('src/models/recipes.js');
  const original = normalizeMeal({
    ...meal,
    strIngredient1: 'Chicken Thighs',
    strMeasure1: '1 lb',
    strIngredient2: 'Egg',
    strMeasure2: '3 Large',
    strIngredient3: 'Garlic',
    strMeasure3: '2 cloves minced',
  });
  assert.equal(original.ingredients[1].quantity, null);
  const cached = {
    ...original,
    ingredients: original.ingredients.map((i) =>
      i.name === 'Egg' ? { ...i, unit: 'large', quantity: 3 } : i,
    ),
  };
  assert.equal(validateRecipe(cached).ingredients[1].quantity, null);
  const result = localizeSelection(cached, {
    id: recipe.id,
    reason: 'Dùng trứng và tỏi',
    titleVi: 'Cơm chiên gà',
    ingredientsVi: ['1 lb Ức gà', '3 quả Trứng lớn', '2 tép Tỏi băm'],
    stepsVi: ['Nấu gà chín.', 'Dùng với cơm.'],
  });
  assert.deepEqual(
    result.ingredients.map((i) => i.name),
    ['Đùi gà', 'Trứng gà', 'Tỏi'],
  );
  const plan = planRecipe(
    validateRecipe(result),
    ['Ức gà', 'Tỏi', 'Trứng gà'].map((name, id) => ({
      name,
      id,
      expiresAt: '2099-01-01',
      quantity: 5,
      unit: 'quả',
    })),
  );
  assert.equal(plan.presentCount, 2);
  assert.deepEqual(planShopping(plan.ingredients, []), [
    { name: 'Đùi gà', unit: 'lb', quantity: 1 },
  ]);
  assert.equal(plan.entries.length, 0);
});
