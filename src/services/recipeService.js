import { supabase, supabaseUrl, supabasePublicKey } from './supabase';
import { validateRecipe } from '../models/recipes';

export async function generateRecipes({
  servings = 2,
  preference = '',
  action = 'recommend',
  query = '',
  message = '',
  requestId,
  useInventory = false,
  recipeId,
  includeMessage = false,
  searchWeb = false,
  webQuery,
}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 55000);
  try {
    let {
      data: { session },
      error: sessionError,
    } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    if (session && session.expires_at <= Date.now() / 1000 + 60) {
      const refreshed = await supabase.auth.refreshSession();
      if (refreshed.error) throw refreshed.error;
      session = refreshed.data.session;
    }
    if (!session) throw new Error('Bạn cần đăng nhập lại để sử dụng AI.');
    // The pinned Functions SDK ignores AbortSignal. Use fetch so timeout really aborts.
    const response = await fetch(`${supabaseUrl}/functions/v1/ai-chef`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        apikey: supabasePublicKey,
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({
        servings,
        preference,
        action,
        query,
        message,
        requestId,
        useInventory,
        recipeId,
        webQuery,
        ...(searchWeb ? { searchWeb } : {}),
      }),
    });
    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error('Máy chủ AI trả về phản hồi không hợp lệ.');
    }
    if (!response.ok) {
      if (response.status === 401) {
        // Only Auth can confirm a revoked session. A gateway error alone must not log users out.
        const verified = await supabase.auth.getUser();
        if (verified.data?.user)
          throw new Error('Bếp AI chưa xác thực được yêu cầu. Vui lòng thử lại.');
        throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
      }
      const failure = new Error(
        response.status === 404 && data?.code === 'NOT_FOUND'
          ? 'Dịch vụ Gemini và danh mục món ăn chưa được triển khai trên máy chủ.'
          : data?.error || 'Chưa kết nối được AI. Vui lòng thử lại.',
      );
      throw failure;
    }
    if (action === 'catalog') {
      if (!Array.isArray(data?.recipes))
        throw new Error('Chưa tải được danh mục. Hãy thử tìm lại.');
      return data;
    }
    if (action === 'cook-guide') {
      const guide = data?.guide;
      if (
        typeof guide?.title !== 'string' ||
        !guide.title.trim() ||
        !Array.isArray(guide.ingredients) ||
        !guide.ingredients.length ||
        !Array.isArray(guide.steps) ||
        !guide.steps.length ||
        !Array.isArray(guide.sources) ||
        !guide.sources.length ||
        [...guide.ingredients, ...guide.steps].some(
          (item) => typeof item !== 'string' || !item.trim(),
        ) ||
        guide.sources.some(
          (source) =>
            typeof source?.title !== 'string' ||
            typeof source?.url !== 'string' ||
            !source.url.startsWith('https://'),
        )
      )
        throw new Error('Chưa có hướng dẫn đầy đủ. Vui lòng thử lại.');
      return guide;
    }
    if (action === 'chat') {
      if (typeof data?.message !== 'string' || !data.message.trim())
        throw new Error('AI chưa trả lời. Hãy thử lại.');
      return includeMessage ? data : data.message;
    }
    if (!Array.isArray(data?.recipes) || data.recipes.length > 3)
      throw new Error('AI chưa trả về công thức hợp lệ. Thử lại hoặc dùng công thức có sẵn.');
    const recipes = data.recipes.map(validateRecipe);
    return includeMessage
      ? { recipes, mode: data.mode, message: typeof data.message === 'string' ? data.message : '' }
      : recipes;
  } catch (error) {
    if (controller.signal.aborted) throw new Error('AI phản hồi quá lâu. Vui lòng thử lại.');
    if (/network request failed|failed to fetch/i.test(error?.message))
      throw new Error('Chưa kết nối được Bếp AI. Kiểm tra mạng rồi thử lại.');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
