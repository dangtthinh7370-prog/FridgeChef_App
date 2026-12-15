import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  TextInput,
  Pressable,
  KeyboardAvoidingView,
  Keyboard,
  Platform,
  Switch,
  Alert,
  Linking,
  ActivityIndicator,
  StyleSheet,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Crypto from 'expo-crypto';
import { Button, PageHeader, ui } from '../../components/AppUI';
import { supabase } from '../../services/supabase';
import { generateRecipes } from '../../services/recipeService';
import { useAuth } from '../../viewmodels/AuthProvider';
import { selectedGuide } from '../../models/recipeDisplay';
import AIMessage from '../../components/AIMessage';
import CookingGuide, { CookingProposal, readCookingReply } from '../../components/CookingGuide';

const chatError = (error) =>
  /network request failed|failed to fetch|fetcherror/i.test(error?.message)
    ? 'Không thể kết nối Bếp AI. Kiểm tra mạng và thử lại.'
    : error.message;
function extractDisplayMessage(raw) {
  if (typeof raw !== 'string') return '';
  const marker = '\n\n[Lưu ý tủ lạnh]:';
  const idx = raw.indexOf(marker);
  return idx !== -1 ? raw.substring(0, idx).trim() : raw;
}

const starters = [
  'Tối nay ăn gì từ tủ lạnh?',
  'Gợi ý món đơn giản với nguyên liệu có sẵn',
  'Giải thích cách làm pasta cho người mới',
];
export default function AIChatScreen({ navigation, route }) {
  const { user } = useAuth();
  const [messages, setMessages] = useState([]),
    [draft, setDraft] = useState(() => route?.params?.initialDraft || '');
  const [useInventory, setUseInventory] = useState(route?.params?.initialUseInventory === true),
    [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true),
    [error, setError] = useState('');
  const [pending, setPending] = useState(null);
  const scroll = useRef(),
    lock = useRef(false),
    alive = useRef(true);
  const alignedMessage = useRef(null);
  const recipe = route?.params?.recipe;
  useEffect(() => {
    if (!route?.params || lock.current) return;
    setDraft(route.params.initialDraft || '');
    setUseInventory(route.params.initialUseInventory === true);
    setPending(null);
    setError('');
  }, [route?.params]);
  const loadHistory = async () => {
    setLoading(true);
    setError('');
    try {
      const result = await supabase
        .from('ai_conversations')
        .select('id,message,reply,created_at')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(50);
      if (result.error) throw result.error;
      if (alive.current) setMessages(result.data.reverse());
    } catch (e) {
      if (alive.current) setError(chatError(e));
    } finally {
      if (alive.current) setLoading(false);
    }
  };
  useEffect(() => {
    alive.current = true;
    loadHistory();
    return () => {
      alive.current = false;
    };
  }, [user.id]);
  const send = async (retry, searchWeb = false) => {
    if (lock.current || loading) return;
    const request = retry || {
      id: Crypto.randomUUID(),
      message: draft.trim(),
      useInventory,
      recipeId: recipe?.id,
      searchWeb,
    };
    if (!request.message) return;
    Keyboard?.dismiss();
    lock.current = true;
    setBusy(true);
    setError('');
    setPending(request);
    setDraft('');
    try {
      const answer = await generateRecipes({
        action: 'chat',
        message: request.message,
        requestId: request.id,
        useInventory: request.useInventory,
        recipeId: request.recipeId,
        includeMessage: true,
        ...(request.searchWeb ? { searchWeb: true } : {}),
      });
      if (!alive.current) return;
      setMessages((rows) => [
        ...rows.filter((r) => r.id !== request.id).slice(-49),
        { id: request.id, message: request.message, reply: answer },
      ]);
      setPending(null);
    } catch (e) {
      if (alive.current) setError(chatError(e));
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const loadGuide = (proposal) => {
    if (recipe?.reason && recipe.source && recipe.id === proposal.recipeId)
      return selectedGuide(recipe);
    return generateRecipes({
      action: 'cook-guide',
      recipeId: proposal.recipeId,
      webQuery: proposal.webQuery,
    });
  };
  const openRecipe = async (id) => {
    if (recipe && recipe.id === id) {
      navigation.navigate('RecipeDetail', { recipe, servings: route.params.servings });
      return;
    }
    const result = await supabase
      .from('recipe_catalog')
      .select('recipe')
      .eq('id', id)
      .maybeSingle();
    if (result.error || !result.data?.recipe) throw new Error('Recipe unavailable');
    navigation.navigate('RecipeDetail', { recipe: result.data.recipe });
  };
  const openWeb = (query) =>
    Linking.openURL(
      'https://www.google.com/search?q=' + encodeURIComponent(query + ' công thức cách làm'),
    ).catch(() => setError('Chưa mở được trình duyệt.'));
  const clear = () =>
    Alert.alert(
      'Xóa hội thoại?',
      'Xóa các tin nhắn đã lưu của bạn trên Supabase. Công thức yêu thích vẫn được giữ.',
      [
        { text: 'Giữ lại', style: 'cancel' },
        {
          text: 'Xóa',
          style: 'destructive',
          onPress: async () => {
            if (lock.current) return;
            lock.current = true;
            setBusy(true);
            try {
              const r = await supabase.from('ai_conversations').delete().eq('user_id', user.id);
              if (r.error) throw r.error;
              setMessages([]);
              setPending(null);
              setError('');
            } catch (e) {
              setError(chatError(e));
            } finally {
              lock.current = false;
              setBusy(false);
            }
          },
        },
      ],
    );
  return (
    <SafeAreaView style={[ui.screen, { backgroundColor: '#F6F5F0' }]}>
      <PageHeader
        title="Bếp AI"
        subtitle={recipe ? 'Đang hỏi về ' + recipe.title : 'Cùng nghĩ món, cùng học nấu'}
        onBack={() => navigation.goBack()}
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Xóa hội thoại"
            disabled={busy || loading}
            onPress={clear}
            style={ui.iconButton}
          >
            <Ionicons name="trash-outline" size={22} color="#61705F" />
          </Pressable>
        }
      />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          ref={scroll}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 24 }}
        >
          <View style={s.intro}>
            <View style={s.badge}>
              <Ionicons name="sparkles" size={29} color="#EEC784" />
            </View>
            <Text style={s.title}>Một người bạn trong bếp</Text>
            <Text style={s.subtitle}>
              Bạn muốn thử món mới hay cần giúp ở một bước nấu? Cứ hỏi mình nhé.
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => navigation.navigate('AIChef')}
              style={s.discover}
            >
              <Text style={{ color: '#D6E6C9', fontWeight: '700' }}>
                Khám phá công thức thế giới →
              </Text>
            </Pressable>
          </View>
          {!!recipe && (
            <View style={ui.card}>
              <Text style={ui.muted}>Đang trao đổi về công thức</Text>
              <Text style={ui.heading}>{recipe.title}</Text>
              <Button
                secondary
                title="Xem lại từng bước"
                onPress={() =>
                  navigation.navigate('RecipeDetail', { recipe, servings: route.params.servings })
                }
              />
            </View>
          )}
          {loading && <ActivityIndicator color="#286343" />}
          {!loading &&
            !messages.length &&
            !pending &&
            starters.map((text) => (
              <Pressable
                accessibilityRole="button"
                key={text}
                disabled={busy}
                onPress={() => setDraft(text)}
                style={s.starter}
              >
                <Text style={ui.body}>{text}</Text>
                <Ionicons name="arrow-up-outline" size={18} color="#286343" />
              </Pressable>
            ))}
          {messages.map((m, index) => {
            const answer = readCookingReply(m.reply);
            return (
              <View
                key={m.id}
                style={{ gap: 12 }}
                onLayout={(event) => {
                  if (index === messages.length - 1 && alignedMessage.current !== m.id) {
                    alignedMessage.current = m.id;
                    scroll.current?.scrollTo({
                      y: Math.max(0, event.nativeEvent.layout.y - 12),
                      animated: true,
                    });
                  }
                }}
              >
                <View style={s.userBubble}>
                  <Text selectable style={{ color: 'white', fontSize: 16, lineHeight: 24 }}>
                    {extractDisplayMessage(m.message)}
                  </Text>
                </View>
                <View style={s.aiBubble}>
                  <Text style={s.aiLabel}>✦ BẾP AI</Text>
                  <AIMessage text={answer.message} />
                  {!!answer.proposal && (
                    <CookingProposal
                      proposal={
                        recipe?.id && answer.proposal.recipeId === recipe.id
                          ? { ...answer.proposal, title: recipe.title }
                          : answer.proposal
                      }
                      onGuide={loadGuide}
                      onOpenRecipe={openRecipe}
                      onWeb={openWeb}
                    />
                  )}
                  {!!answer.guide && (
                    <CookingGuide guide={answer.guide} onOpenRecipe={openRecipe} />
                  )}
                  {!!answer.webQuery && (
                    <Button
                      secondary
                      title="Mở tìm kiếm Google"
                      onPress={() => openWeb(answer.webQuery)}
                    />
                  )}
                </View>
              </View>
            );
          })}
          {!!pending && (
            <View
              style={s.userBubble}
              onLayout={() => scroll.current?.scrollToEnd({ animated: true })}
            >
              <Text style={{ color: 'white', fontSize: 16, lineHeight: 24 }}>
                {extractDisplayMessage(pending.message)}
              </Text>
            </View>
          )}
          {busy && (
            <View style={ui.row}>
              <ActivityIndicator color="#286343" />
              <Text accessibilityLiveRegion="polite" style={ui.muted}>
                {pending?.searchWeb
                  ? 'Đang tìm công thức có nguồn…'
                  : pending
                    ? 'Bếp AI đang suy nghĩ…'
                    : 'Đang xóa hội thoại…'}
              </Text>
            </View>
          )}
          {!!error && (
            <View style={ui.card} onLayout={() => scroll.current?.scrollToEnd({ animated: true })}>
              <Text accessibilityRole="alert" style={ui.error}>
                {error}
              </Text>
              {pending && !busy && (
                <Button secondary title="Gửi lại tin nhắn" onPress={() => send(pending)} />
              )}
              {!pending && !busy && (
                <Button secondary title="Tải lại hội thoại" onPress={loadHistory} />
              )}
            </View>
          )}
        </ScrollView>
        <View style={s.composer}>
          <View style={[ui.row, { justifyContent: 'space-between' }]}>
            <View style={{ flex: 1 }}>
              <Text style={s.contextTitle}>Dùng nguyên liệu trong tủ lạnh</Text>
              <Text style={ui.muted}>
                {useInventory ? 'Ưu tiên món dùng nguyên liệu còn hạn trong tủ' : 'Không gửi dữ liệu tồn kho mới'}
              </Text>
            </View>
            <Switch
              accessibilityLabel="Cho AI dùng dữ liệu tủ lạnh"
              value={useInventory}
              onValueChange={(enabled) => {
                setUseInventory(enabled);
                if (pending) {
                  setDraft(pending.message);
                  setPending(null);
                  setError('');
                }
              }}
              disabled={busy}
              trackColor={{ true: '#286343' }}
            />
          </View>
          <View style={s.inputRow}>
            <TextInput
              accessibilityLabel="Tin nhắn cho Bếp AI"
              placeholder="Hỏi Bếp AI điều gì đó…"
              value={draft}
              onChangeText={setDraft}
              multiline
              maxLength={2000}
              editable={!busy && !pending}
              style={s.input}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Gửi tin nhắn"
              disabled={busy || loading || !draft.trim() || !!pending}
              onPress={() => send()}
              style={[s.send, (busy || loading || !draft.trim() || pending) && { opacity: 0.4 }]}
            >
              <Ionicons name="arrow-up" size={25} color="white" />
            </Pressable>
          </View>
          {pending && !busy && (
            <Pressable
              accessibilityRole="button"
              style={ui.iconButton}
              onPress={() => {
                setDraft(extractDisplayMessage(pending.message));
                setPending(null);
                setError('');
              }}
            >
              <Text style={ui.muted}>Chỉnh sửa câu hỏi</Text>
            </Pressable>
          )}
          {!!draft.trim() && (
            <Button
              secondary
              title="AI tìm công thức trên Google"
              disabled={busy || loading || !!pending}
              onPress={() => send(undefined, true)}
            />
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  intro: { backgroundColor: '#183F31', borderRadius: 26, padding: 22, gap: 10 },
  badge: {
    width: 50,
    height: 50,
    borderRadius: 17,
    backgroundColor: '#2C5747',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { color: 'white', fontSize: 25, fontWeight: '800' },
  subtitle: { color: '#D2DFD1', fontSize: 15, lineHeight: 23 },
  discover: { paddingVertical: 12, minHeight: 44 },
  starter: {
    backgroundColor: 'white',
    borderRadius: 17,
    padding: 15,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderColor: '#E0E5D9',
    borderWidth: 1,
  },
  userBubble: {
    backgroundColor: '#286343',
    padding: 16,
    borderRadius: 20,
    borderBottomRightRadius: 5,
    marginLeft: 36,
    alignSelf: 'flex-end',
  },
  aiBubble: {
    backgroundColor: 'white',
    borderRadius: 20,
    borderBottomLeftRadius: 5,
    padding: 18,
    marginRight: 12,
    gap: 8,
  },
  aiLabel: { fontSize: 11, fontWeight: '800', letterSpacing: 1.4, color: '#618166' },
  answer: { fontSize: 16, lineHeight: 26, color: '#263B2C' },
  composer: {
    padding: 12,
    gap: 8,
    backgroundColor: 'white',
    borderTopWidth: 1,
    borderColor: '#DEE5D8',
  },
  contextTitle: { fontSize: 13, fontWeight: '700', color: '#344E39' },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    borderRadius: 22,
    backgroundColor: '#F0F3EC',
    padding: 8,
  },
  input: { flex: 1, minHeight: 44, maxHeight: 120, fontSize: 16, padding: 10, color: '#243B2B' },
  send: {
    height: 44,
    width: 44,
    borderRadius: 22,
    backgroundColor: '#286343',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
