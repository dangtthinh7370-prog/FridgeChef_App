const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const babel = require('@babel/core');
const { code } = babel.transformSync(
  fs.readFileSync('supabase/functions/_shared/chat.js', 'utf8'),
  {
    configFile: false,
    babelrc: false,
    plugins: ['@babel/plugin-transform-modules-commonjs'],
  },
);
function fixture(options = {}) {
  const reads = [],
    writes = [];
  let claims = 0,
    calls = 0,
    body,
    lastUrl;
  const client = {
    from(table) {
      reads.push(table);
      const q = {
        select() {
          return q;
        },
        eq() {
          return q;
        },
        gte(column, date) {
          options.since = date;
          assert.equal(column, 'expiresAt');
          return q;
        },
        order() {
          return q;
        },
        maybeSingle: async () => ({
          data:
            table === 'profiles'
              ? {
                  display_name: 'Thái',
                  food_likes: 'Nấm',
                  food_limits: 'Giảm ngọt',
                  food_dislikes: 'Cá',
                }
              : table === 'recipe_catalog'
                ? { recipe: options.catalog?.[0]?.recipe || { title: 'Pasta' } }
                : options.cached
                  ? { reply: 'Saved response' }
                  : null,
          error: null,
        }),
        limit: async () => ({
          data:
            table === 'ai_conversations'
              ? options.history || [{ message: 'Previous question', reply: 'Previous answer' }]
              : table === 'recipe_catalog'
                ? options.catalog || []
                : (
                    options.inventory || [
                      { name: 'Rice', quantity: 1, unit: 'kg', expiresAt: '2099-01-01' },
                    ]
                  ).filter((item) => !options.since || item.expiresAt >= options.since),
          error: null,
        }),
      };
      return q;
    },
    rpc: async () => {
      claims++;
      return { data: options.allowed !== false, error: null };
    },
  };
  const admin = {
    from: () => ({
      upsert: async (row) => {
        writes.push(row);
        return { error: options.saveError ? new Error('write') : null };
      },
    }),
  };
  const exports = {};
  new Function('exports', 'require', 'fetch', code)(
    exports,
    (name) => require('./load-source.cjs')('supabase/functions/_shared/' + name),
    async (_url, request) => {
      calls++;
      lastUrl = _url;
      body = JSON.parse(request.body);
      if (options.firstBusy && calls === 1) return Response.json({}, { status: 503 });
      if (body.tools && options.webResponse) return Response.json(options.webResponse);
      if (body.tools && options.webUnavailable) return Response.json({}, { status: 429 });
      return new Response(
        JSON.stringify({
          candidates: [
            {
              finishReason: options.truncated ? 'MAX_TOKENS' : 'STOP',
              content: { parts: [{ text: options.answer || 'Hướng dẫn nấu ăn.' }] },
            },
          ],
        }),
        { status: 200 },
      );
    },
  );
  const invoke = (extra = {}) =>
    exports.chat({
      client,
      admin,
      user: { id: 'owner-a' },
      input: {
        message: 'Hướng dẫn món này',
        requestId: 'a0000000-0000-4000-8000-000000000001',
        ...extra,
      },
      geminiKey: 'server-only',
      model: 'gemini-3.1-flash-lite',
      searchModel: 'gemini-2.5-flash-lite',
      reply: (data, status = 200) => ({ data, status }),
    });
  const cook = (input) =>
    exports.cookGuide({
      client,
      alternateModel: 'backup-model',
      input,
      geminiKey: 'server-only',
      model: 'gemini-3.1-flash-lite',
      searchModel: 'gemini-2.5-flash-lite',
      reply: (data, status = 200) => ({ data, status }),
    });
  return { invoke, cook, reads, writes, stats: () => ({ claims, calls, body, lastUrl }) };
}
test('chat omits inventory by default, sends display name and preserves conversation order', async () => {
  const f = fixture();
  assert.equal((await f.invoke()).status, 200);
  assert.ok(!f.reads.includes('food_items'));
  const content = f.stats().body.contents;
  assert.deepEqual(
    content.map((x) => x.role),
    ['user', 'model', 'user'],
  );
  const context = JSON.parse(content[2].parts[0].text);
  assert.equal(context.displayName, 'Thái');
  assert.deepEqual(context.foodPreferences, { likes: 'Nấm', limits: 'Giảm ngọt', dislikes: 'Cá' });
  assert.equal(context.inventory, undefined);
  assert.equal(context.inventoryShared, false);
  assert.equal(context.email, undefined);
  assert.equal(context.user_id, undefined);
  assert.equal(f.writes[0].user_id, 'owner-a');
});
test('chat includes inventory and canonical recipe only when requested', async () => {
  const f = fixture();
  await f.invoke({ useInventory: true, recipeId: 'themealdb-52772' });
  assert.ok(f.reads.includes('food_items'));
  assert.ok(f.reads.includes('recipe_catalog'));
  const context = JSON.parse(f.stats().body.contents.at(-1).parts[0].text);
  assert.equal(context.inventory[0].name, 'Rice');
  assert.equal(context.recipe.title, 'Pasta');
});
test('retry of a saved exchange returns persisted answer without a provider call', async () => {
  const f = fixture({ cached: true });
  assert.equal((await f.invoke()).data.message, 'Saved response');
  assert.equal(f.stats().calls, 0);
  assert.equal(f.stats().claims, 0);
  assert.equal(f.writes.length, 0);
});
test('invalid chat and failed saves are rejected while interrupted AI gets a labeled response', async () => {
  const bad = fixture();
  assert.equal((await bad.invoke({ message: ' ' })).status, 400);
  assert.equal(bad.stats().calls, 0);
  const incomplete = fixture({ truncated: true });
  const response = await incomplete.invoke();
  assert.equal(response.status, 200);
  assert.match(response.data.message, /Gemini chưa trả lời/);
  assert.equal(incomplete.writes.length, 1);
  assert.equal((await fixture({ saveError: true }).invoke()).status, 503);
});

test('chat is not blocked by the previous application quota', async () => {
  const f = fixture({ allowed: false });
  assert.equal((await f.invoke()).status, 200);
  assert.equal(f.stats().claims, 0);
  assert.equal(f.stats().calls, 1);
});

test('chat proposes a catalog recipe and fetches the guide only on request', async () => {
  const recipe = {
    id: 'themealdb-52772',
    title: 'Pasta',
    area: 'Italian',
    source: { provider: 'TheMealDB', id: '52772', url: 'https://www.themealdb.com/meal/52772' },
    ingredients: [{ name: 'Pasta', measure: '200 g' }],
    steps: [{ desc: 'Luộc mì.' }],
  };
  const f = fixture({
    catalog: [{ id: recipe.id, recipe }],
    answer: JSON.stringify({ message: 'Mình chọn Pasta.', recipeId: recipe.id }),
  });
  const { data } = await f.invoke({ message: 'Cách làm pasta' });
  assert.equal(data.message, 'Mình chọn Pasta.');
  assert.equal(data.proposal.recipeId, recipe.id);
  assert.equal(data.guide, undefined);
  assert.equal(data.proposal.steps, undefined);
  const { data: cooking } = await f.cook({ recipeId: recipe.id });
  assert.equal(cooking.guide.recipeId, recipe.id);
  assert.deepEqual(cooking.guide.ingredients, ['Pasta · 200 g']);
  assert.deepEqual(cooking.guide.steps, ['Luộc mì.']);
  assert.match(f.writes[0].reply, /^FC_CHAT_V1:/);
});

test('web chat uses Google metadata and only shows a guide with actual cited sources', async () => {
  const content = {
    parts: [
      {
        text:
          String.fromCharCode(96).repeat(3) +
          'json\n' +
          JSON.stringify([
            {
              message: 'Mình tìm được bánh căn.',
              title: 'Bánh căn',
              origin: 'Phan Rang',
              ingredients: ['Bột gạo'],
              steps: ['Đổ bột vào khuôn.'],
            },
          ]) +
          '\n' +
          String.fromCharCode(96).repeat(3),
      },
      { text: 'Bánh căn có xuất xứ ở Phan Rang.' },
    ],
  };
  const f = fixture({
    webResponse: {
      candidates: [
        {
          finishReason: 'STOP',
          content,
          groundingMetadata: {
            groundingChunks: [
              { web: { uri: 'https://example.com/banh-can', title: 'Công thức bánh căn' } },
            ],
            groundingSupports: [{ groundingChunkIndices: [0] }],
            searchEntryPoint: {
              renderedContent:
                '<a href="https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc123">bánh căn</a>',
            },
          },
        },
      ],
    },
  });
  const { data } = await f.invoke({
    searchWeb: true,
    useInventory: true,
    message: 'Bánh căn Phan Rang',
  });
  assert.equal(data.proposal.sources[0].url, 'https://example.com/banh-can');
  assert.equal(data.proposal.suggestions[0].title, 'bánh căn');
  assert.equal(data.guide, undefined);
  assert.match(f.stats().lastUrl, /gemini-2\.5-flash-lite:generateContent$/);
  assert.equal(data.proposal.ingredients, undefined);
  assert.match(JSON.stringify(f.stats().body), /Chưa liệt kê nguyên liệu/);
  const { data: cooking } = await f.cook({ webQuery: data.proposal.webQuery });
  assert.deepEqual(cooking.guide.steps, ['Đổ bột vào khuôn.']);
  assert.match(f.stats().lastUrl, /gemini-2\.5-flash-lite:generateContent$/);
  assert.doesNotMatch(JSON.stringify(f.stats().body), /Rice|displayName/);
  assert.doesNotMatch(f.writes[0].reply, /example.com|Đổ bột/);
  const empty = fixture({ webResponse: { candidates: [{ finishReason: 'STOP', content }] } });
  const noSource = (await empty.invoke({ searchWeb: true, message: 'Bánh căn Phan Rang' })).data;
  assert.equal(noSource.guide, undefined);
  assert.equal(noSource.webQuery, 'Bánh căn Phan Rang');
  const limited = fixture({ webUnavailable: true });
  assert.equal((await limited.invoke({ searchWeb: true })).data.guide, undefined);
});

test('malformed provider JSON is not returned as visible chat text', async () => {
  const f = fixture({ answer: '{"message": "Dở dang' });
  const { data } = await f.invoke();
  assert.match(data.message, /Gemini chưa trả lời/);
  assert.doesNotMatch(data.message, /"message"/);
});

test('Google Search plain text headings form a usable recipe guide when cited', async () => {
  const content = {
    parts: [
      {
        text: [
          '**Tên món:** Bánh căn',
          '**Xuất xứ:** Phan Rang',
          '**Mô tả:** Đây là bánh nướng trong khuôn.',
          '## Nguyên liệu:',
          '- Bột gạo 200 g',
          '## Các bước:',
          '1. Trộn bột.',
          '2. Đổ vào khuôn.',
        ].join('\n'),
      },
    ],
  };
  const f = fixture({
    webResponse: {
      candidates: [
        {
          finishReason: 'STOP',
          content,
          groundingMetadata: {
            groundingChunks: [
              { web: { uri: 'https://example.com/banh-can', title: 'Nguồn bánh căn' } },
            ],
            groundingSupports: [{ groundingChunkIndices: [0] }],
          },
        },
      ],
    },
  });
  const result = await f.cook({ webQuery: 'Bánh căn' });
  assert.equal(result.status, 200);
  assert.deepEqual(result.data.guide.ingredients, ['Bột gạo 200 g']);
  assert.deepEqual(result.data.guide.steps, ['Trộn bột.', 'Đổ vào khuôn.']);
});

test('chat removes expired lots before limiting stock and ranks Vietnamese ingredients first', async () => {
  const catalog = Array.from({ length: 18 }, (_, i) => ({
    recipe: {
      source: { provider: 'TheMealDB' },
      id: String(i),
      title: 'Dish ' + i,
      ingredients: [{ name: i === 17 ? 'Chicken' : 'Pork' }],
    },
  }));
  const f = fixture({
    inventory: [
      { name: 'Thịt gà', expiresAt: '2099-01-01' },
      { name: 'Pork', expiresAt: '2000-01-01' },
    ],
    catalog,
  });
  await f.invoke({ useInventory: true });
  const context = JSON.parse(f.stats().body.contents.at(-1).parts[0].text);
  assert.deepEqual(
    context.inventory.map((x) => x.name),
    ['Thịt gà'],
  );
  assert.equal(context.catalog[0].id, '17');
});

test('guide retains late steps and full instructions from the source', async () => {
  const steps = Array.from({ length: 12 }, (_, i) => ({ desc: 'Nấu bước ' + (i + 1) }));
  steps[0].desc = 'Đảo đều. '.repeat(85).trim();
  const recipe = {
    source: { provider: 'TheMealDB', id: '123', url: 'https://www.themealdb.com/meal/123' },
    id: 'themealdb-123',
    title: 'Soup',
    ingredients: [{ name: 'Rice' }],
    steps,
  };
  const { data } = await fixture({ catalog: [{ recipe }] }).cook({ recipeId: recipe.id });
  assert.equal(data.guide.steps.length, 12);
  assert.equal(data.guide.steps[0], steps[0].desc);
});

test('a disabled fridge is not reported as empty or inferred from chat history', async () => {
  const f = fixture();
  const question = await f.invoke({ message: 'Hiện giờ trong tủ lạnh của mình đang có gì?' });
  assert.match(question.data.message, /bật/);
  assert.equal(f.stats().calls, 0);
  assert.equal(f.writes.length, 1);
  assert.ok(!f.reads.includes('food_items'));
  const history = fixture({ answer: 'Bạn có 3 quả cà chua.' });
  await history.invoke({ message: 'Trong tủ còn gì?', useInventory: true });
  const next = fixture({ history: history.writes });
  await next.invoke({ message: 'Cách làm pasta?' });
  assert.doesNotMatch(JSON.stringify(next.stats().body.contents), /cà chua|Trong tủ còn gì/);
  assert.equal(next.stats().body.contents.length, 1);
});
test('English instructions with accented words still request translation and use localized names', async () => {
  const recipe = {
    source: { provider: 'TheMealDB', id: '321', url: 'https://www.themealdb.com/meal/321' },
    id: 'themealdb-321',
    title: 'Chicken',
    ingredients: [{ name: 'Chicken Thighs', measure: '1 lb' }],
    steps: [{ desc: 'Sauté the chicken for 5 minutes.' }],
  };
  const f = fixture({
    catalog: [{ recipe }],
    firstBusy: true,
    answer: JSON.stringify({ steps: ['Xào gà trong 5 phút.'] }),
  });
  const { data } = await f.cook({ recipeId: recipe.id });
  assert.equal(f.stats().calls, 2);
  assert.match(f.stats().lastUrl, /backup-model/);
  assert.deepEqual(data.guide.steps, ['Xào gà trong 5 phút.']);
  assert.deepEqual(data.guide.ingredients, ['Đùi gà · 1 lb']);
  await f.invoke({ recipeId: recipe.id });
  const prompt = JSON.parse(f.stats().body.contents.at(-1).parts[0].text);
  assert.equal(prompt.recipe.ingredients[0].name, 'Đùi gà');
  assert.equal(recipe.ingredients[0].name, 'Chicken Thighs');
});

test('one changed number cannot discard the other translated guide steps', async () => {
  const recipe = {
    id: 'themealdb-52772',
    title: 'Chicken',
    source: { provider: 'TheMealDB', id: '52772', url: 'https://www.themealdb.com/meal/52772' },
    ingredients: [{ name: 'Chicken' }],
    steps: [{ desc: 'Cook for 12 minutes.' }, { desc: 'Serve hot.' }],
  };
  const f = fixture({
    catalog: [{ recipe }],
    answer: JSON.stringify({ steps: ['Nấu 2 phút.', 'Ăn nóng.'] }),
  });
  const { data } = await f.cook({ recipeId: recipe.id });
  assert.deepEqual(data.guide.steps, ['Cook for 12 minutes.', 'Ăn nóng.']);
  assert.deepEqual(JSON.parse(f.stats().body.contents[0].parts[0].text), ['Cook for 12 minutes.']);
});
