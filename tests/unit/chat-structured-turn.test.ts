import { beforeEach, describe, expect, it, vi } from "vitest";

type TestRecord = { id: string; fields: Record<string, unknown> };

const createChatCompletion = vi.fn();
const createRecord = vi.fn();
const listRecordsWhere = vi.fn();
const listRecordsWhereAll = vi.fn(async () => []);
const getRecord = vi.fn();
const createEvent = vi.fn();
const getSessionUser = vi.fn();
const getActiveLanguageProfile = vi.fn();
const getTutorContext = vi.fn();
const translateText = vi.fn(async (text: string) => ({ translation: text }));

vi.mock("../../lib/ai/client", () => ({ createChatCompletion }));
vi.mock("../../lib/learning/translation", () => ({ translateText }));
vi.mock("../../lib/supabase/client", () => ({
  getTeableClient: () => ({ createRecord, listRecordsWhere, listRecordsWhereAll, getRecord, createEvent }),
  TeableRequestError: class TeableRequestError extends Error {
    status = 500;
  }
}));
vi.mock("../../lib/learning/profile", () => ({ getSessionUser, getActiveLanguageProfile }));
vi.mock("../../lib/learning/tutor-context", () => ({
  getTutorContext,
  formatTutorContext: () => ""
}));
vi.mock("../../lib/learning/topics", () => ({ createTopic: vi.fn() }));
vi.mock("../../lib/learning/access", () => ({
  assertPracticeReady: vi.fn(),
  LearningStateError: class LearningStateError extends Error {
    constructor(
      message: string,
      public status = 400
    ) {
      super(message);
    }
  }
}));
vi.mock("../../lib/learning/conversation-state", () => ({
  isMutableConversationStatus: () => true,
  selectScopedConversation: vi.fn()
}));
vi.mock("../../lib/learning/quick-actions", () => ({ getConversationQuickActionPrompt: vi.fn() }));

const {
  buildStructuredTutorPrompt,
  buildTutorSystemPrompt,
  getConversation,
  getConversationWithTutorStart,
  parseLearningAnalysis,
  runConversationQuickAction,
  sendConversationMessage
} = await import("../../lib/learning/conversations");

describe("turno estruturado do chat", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createChatCompletion.mockReset();

    getSessionUser.mockResolvedValue({ id: "user-1", fields: {} });
    getActiveLanguageProfile.mockResolvedValue({
      id: "profile-1",
      fields: { language_code: "en", language_name: "Inglês", level: "B1" }
    });
    getTutorContext.mockResolvedValue({});
    getRecord.mockImplementation(async (table: string, id: string) => {
      if (table === "conversations") {
        return {
          id,
          fields: {
            Name: "Chat",
            user_id: "user-1",
            language_profile_id: "profile-1",
            topic_id: "",
            status: "active",
            started_at: "2026-08-01T00:00:00.000Z"
          }
        };
      }
      return null;
    });
    listRecordsWhere.mockResolvedValue([]);
    createEvent.mockResolvedValue({});
    createRecord.mockImplementation(async (_table: string, fields: Record<string, unknown>): Promise<TestRecord> => ({
      id: `record-${createRecord.mock.calls.length}`,
      fields
    }));
    createChatCompletion.mockResolvedValue({
      content: JSON.stringify({ assistant_reply: "Nice point!", corrections: [], words: [] }),
      tokensUsed: 10
    });
  });

  it('round09 does not persist a conditional gender correction without speaker evidence', async () => {
    createChatCompletion.mockResolvedValue({ content: JSON.stringify({ assistant_reply: 'Qué bien.', words: [], corrections: [{ original: 'Estoy tranquila', corrected: 'Estoy tranquilo', explanation: 'Se o falante é masculino, use tranquilo; se for feminina, tranquila está correto.', error_type: 'grammar', severity: 'low' }] }), tokensUsed: 10 });
    const result = await sendConversationMessage('conv-1', 'Estoy tranquila. Tengo una lista de tareas. Hay frutas en casa.');
    expect(result.corrections).toEqual([]);
    expect(createRecord.mock.calls.filter(([table]) => table === 'corrections')).toHaveLength(0);
  });

  it('recovers literal spelling feedback without losing an existing valid correction', async () => {
    createChatCompletion.mockResolvedValueOnce({content:JSON.stringify({assistant_reply:'Entiendo.',corrections:[
      {original:'Es más sobre vendas',corrected:'Es más sobre ventas',explanation:'Use ventas no contexto comercial.'},
      {original:'yo fue',corrected:'yo fui',explanation:'Use fui com yo.'}
    ]})}).mockResolvedValueOnce({content:JSON.stringify({corrected_text:'Es más sobre vendas y ayer yo fue a la tienda.',explanation:'Em espanhol, escreva más.'})});
    const result=await sendConversationMessage('conv-1','Es mais sobre vendas y ayer yo fue a la tienda.');
    expect(result.corrections.map(row=>row.fields.original_text)).toEqual(['yo fue','Es mais sobre vendas y ayer yo fue a la tienda.']);
    expect(result.assistantMessage.fields.text).toBe('Entiendo.');
    expect(createChatCompletion).toHaveBeenCalledTimes(2);
    expect(createChatCompletion.mock.calls[1][1]).toMatchObject({operation:'chat.correction-repair',timeoutMs:8000});
  });

  it('preserves valid feedback if quotation recovery fails and never attaches a fuzzy quote', async () => {
    createChatCompletion.mockResolvedValueOnce({content:JSON.stringify({assistant_reply:'Entiendo.',corrections:[
      {original:'Es más sobre vendas',corrected:'Es más sobre ventas',explanation:'Proposta com original errado.'},
      {original:'yo fue',corrected:'yo fui',explanation:'Use fui.'}
    ]})}).mockRejectedValueOnce(Error('timeout'));
    const result=await sendConversationMessage('conv-1','Es mais sobre vendas y ayer yo fue a la tienda.');
    expect(result.corrections.map(row=>row.fields.original_text)).toEqual(['yo fue']);
    expect(result.assistantMessage.fields.text).toBe('Entiendo.');
  });

  it('rechecks discarded no-op feedback without accepting unchanged replacements', async () => {
    createChatCompletion.mockResolvedValueOnce({content:JSON.stringify({assistant_reply:'Entiendo.',corrections:[
      {original:'Es',corrected:'Es',explanation:'Explicação inválida.'}
    ]})}).mockResolvedValueOnce({content:JSON.stringify({corrected_text:'Es más sobre vendas.',explanation:'Use o advérbio espanhol más.'})});
    const result=await sendConversationMessage('conv-1','Es mais sobre vendas.');
    expect(result.corrections.map(row=>row.fields.original_text)).toEqual(['Es mais sobre vendas.']);
    expect(result.assistantMessage.fields.text).toBe('Entiendo.');
    expect(createChatCompletion).toHaveBeenCalledTimes(2);
    for(const [messages] of createChatCompletion.mock.calls){
      expect(messages.filter((m:{role:string})=>m.role==='system')).toHaveLength(1);
    }
  });

  it('reviews silent spelling changes without losing the first valid correction', async () => {
    createChatCompletion.mockResolvedValueOnce({content:JSON.stringify({assistant_reply:'Ah, entiendo, es más sobre ventas.',corrections:[
      {original:'Es mais',corrected:'Es más',explanation:'Use más em espanhol.'}
    ]})}).mockResolvedValueOnce({content:JSON.stringify({corrected_text:'Es más sobre ventas.',explanation:'Ventas é a palavra para vendas comerciais.'})});
    const result=await sendConversationMessage('conv-1','Es mais sobre vendas.');
    expect(result.corrections.map(row=>row.fields.corrected_text)).toEqual(['Es más','Es más sobre ventas.']);
    expect(result.assistantMessage.fields.text).toBe('Ah, entiendo, es más sobre ventas.');
    expect(createChatCompletion).toHaveBeenCalledTimes(2);
  });

  it('keeps a clean grounded spelling correction in a single LLM call without running an extra repair pass', async () => {
    createChatCompletion.mockResolvedValueOnce({content:JSON.stringify({assistant_reply:'Qué bueno que tomaste esa decisión.',corrections:[
      {original:'decision',corrected:'decisión',explanation:'Use o acento.'}
    ]}),tokensUsed:10});
    const result=await sendConversationMessage('conv-1','Hice una decision para hablar con clientes.');
    expect(result.corrections.map(row=>row.fields.corrected_text)).toEqual(['decisión']);
    expect(result.assistantMessage.fields.tokens_used).toBe(10);
    expect(createChatCompletion).toHaveBeenCalledTimes(1);
  });

  it('does not trigger a redundant review call when the primary correction is already valid', async () => {
    createChatCompletion.mockResolvedValueOnce({content:JSON.stringify({assistant_reply:'Entiendo.',corrections:[
      {original:'mais',corrected:'más',explanation:'Más é o advérbio de quantidade.'}
    ]}),tokensUsed:10});
    const result=await sendConversationMessage('conv-1','Es mais sobre vendas.');
    expect(result.corrections).toHaveLength(1);
    expect(result.corrections[0].fields.original_text).toBe('mais');
    expect(result.corrections[0].fields.explanation).toContain('advérbio');
    expect(result.assistantMessage.fields.tokens_used).toBe(10);
    expect(createChatCompletion).toHaveBeenCalledTimes(1);
    expect(translateText).not.toHaveBeenCalled();
  });

  it('does not manufacture corrections or run a reviewer for valid ambiguous vocabulary', async () => {
    const result=await sendConversationMessage('conv-1','Necesito vendas para cubrir una herida.');
    expect(result.corrections).toEqual([]);
    expect(createChatCompletion).toHaveBeenCalledTimes(1);
  });

  it("pede JSON mode, thinking desligado e orçamento de tokens suficiente ao modelo", async () => {
    await sendConversationMessage("conv-1", "I goes to school yesterday.");

    expect(createChatCompletion).toHaveBeenCalledTimes(1);
    const options = createChatCompletion.mock.calls[0][1];
    expect(options.responseFormat).toBe("json");
    expect(options.disableThinking).toBe(true);
    expect(options.maxTokens).toBeGreaterThanOrEqual(1200);
  });

  it('moves the observed inline correction into the dedicated corrections on a bounded repair', async () => {
    createChatCompletion.mockResolvedValueOnce({ content: JSON.stringify({
      assistant_reply: 'Leer es una excelente idea. Recuerda que se dice "pensar", no "piensar". ¿Qué libro prefieres?',
      corrections: [], words: [],
    }), tokensUsed: 10 }).mockResolvedValueOnce({ content: JSON.stringify({
      assistant_reply: 'Leer es una excelente idea. ¿Qué libro prefieres?',
      corrections: [{original: 'piensar', corrected: 'pensar', explanation: 'Use a forma do infinitivo, sem o i extra.'}], words: [],
    }), tokensUsed: 8 });
    const result = await sendConversationMessage('conv-1', 'Quiero leer para piensar mejor.');
    expect(result.assistantMessage.fields.text).toBe('Leer es una excelente idea. ¿Qué libro prefieres?');
    expect(result.corrections[0].fields.original_text).toBe('piensar');
    expect(result.corrections[0].fields.explanation).toContain('infinitivo');
    expect(createChatCompletion).toHaveBeenCalledTimes(2);
    expect(createChatCompletion.mock.calls[1][1].timeoutMs).toBeLessThanOrEqual(8_000);
  });

  it('retains structured corrections and conversational text when inline repair fails', async () => {
    createChatCompletion.mockResolvedValueOnce({ content: JSON.stringify({
      assistant_reply: '¡Qué buena idea! Recuerda que en español se dice "mañana" sin la "n" extra al final. ¿Quieres un plato amarillo?',
      corrections: [{ original: 'mañanan', corrected: 'mañana', explanation: 'Escreva sem o n extra no final.' }], words: [],
    }), tokensUsed: 10 }).mockRejectedValueOnce(new Error('timeout'));
    const result = await sendConversationMessage('conv-1', 'Quiero volver mañanan.');
    expect(result.assistantMessage.fields.text).toBe('¡Qué buena idea! ¿Quieres un plato amarillo?');
    expect(result.corrections).toHaveLength(1);
    expect(createChatCompletion).toHaveBeenCalledTimes(2);
  });

  it("mantém a correção quando o modelo responde JSON válido", async () => {
    createChatCompletion.mockResolvedValue({
      content: JSON.stringify({
        assistant_reply: "Almost! Try again.",
        corrections: [
          {
            original: "I goes",
            corrected: "I went",
            error_type: "grammar",
            explanation: "Use o passado simples.",
            severity: "medium",
            should_interrupt: true
          }
        ],
        words: []
      }),
      tokensUsed: 10
    });

    const result = await sendConversationMessage("conv-1", "I goes to school yesterday.");

    expect(result.corrections).toHaveLength(1);
    expect(result.assistantMessage.fields.text).toBe("Almost! Try again.");
    expect(translateText).not.toHaveBeenCalled();
  });

  it('não salva erros históricos repetidos pela IA na mensagem atual', async () => {
    createChatCompletion.mockResolvedValue({ content: JSON.stringify({
      assistant_reply: 'Entiendo.', words: [], corrections: [
        { original: 'No tengo muy amigos', corrected: 'No tengo muchos amigos', explanation: 'Use muchos.' },
        { original: 'A menudo a estoy sola', corrected: 'A menudo estoy sola', explanation: 'Sem preposição.' },
        { original: 'necesito Un amigo', corrected: 'necesito un amigo', explanation: 'Use minúscula.' },
      ],
    }) });
    const result = await sendConversationMessage('conv-1', 'Si, necesito Un amigo también.');
    expect(result.corrections).toHaveLength(1);
    expect(result.corrections[0].fields.original_text).toBe('necesito Un amigo');
    expect(result.corrections[0].fields.message_id).toBe(result.userMessage.id);
    expect(createRecord.mock.calls.filter(([table]) => table === 'corrections')).toHaveLength(1);
    expect(createChatCompletion).toHaveBeenCalledTimes(1);
  });

  it('round09 preserves historical correction eligibility on repeated reads for idempotent re-end', async () => {
    const explanation = 'Se o falante é masculino, use tranquilo; se for feminina, tranquila está correto.';
    listRecordsWhere.mockImplementation(async (table: string) => table === 'messages' ? [
      { id: 'historical-gender-message', fields: { conversation_id: 'conv-1', role: 'user', text: 'Estoy tranquila.', created_at: '2026-10-19T00:00:00Z' } },
    ] : table === 'corrections' ? [
      { id: 'historical-gender-correction', fields: { conversation_id: 'conv-1', message_id: 'historical-gender-message', original_text: 'Estoy tranquila', corrected_text: 'Estoy tranquilo', explanation, created_at: '2026-10-19T00:00:01Z' } },
    ] : []);
    const { buildChatVocabularyPlan } = await import('@talkito/contracts');
    const read = async () => {
      const context = (await getConversation('conv-1'))!;
      expect(context.corrections.map(row => row.id)).toEqual(['historical-gender-correction']);
      return buildChatVocabularyPlan({ messages: context.messages, corrections: context.corrections, language: 'es', knownSpellings: ['tranquila'], inventoryVersion: 'historical-ledger' });
    };
    const first = await read();
    const repeated = await read();
    expect(repeated).toEqual(first);
    expect(first.known[0]).toMatchObject({ normalized: 'tranquila', eligibleCount: 0, incorrectCount: 1 });
    expect(first.known[0].occurrences[0].eligible).toBe(false);
    expect(createRecord).not.toHaveBeenCalled();
  });

  it('oculta a associação incorreta no histórico sem apagar a correção original', async () => {
    listRecordsWhere.mockImplementation(async (table: string) => table === 'messages' ? [
      { id: 'old-message', fields: { conversation_id: 'conv-1', role: 'user', text: 'No tengo muy amigos', created_at: '2026-10-09T00:40:00Z' } },
      { id: 'new-message', fields: { conversation_id: 'conv-1', role: 'user', text: 'Necesito un amigo también', created_at: '2026-10-09T00:43:00Z' } },
    ] : table === 'corrections' ? ['old-message', 'new-message'].map((id) => ({ id: `correction-${id}`, fields: {
      conversation_id: 'conv-1', message_id: id, original_text: 'No tengo muy amigos', corrected_text: 'No tengo muchos amigos', created_at: '2026-10-09T00:43:10Z',
    } })) : []);
    const result = await getConversation('conv-1');
    expect(result?.corrections.map((correction) => correction.id)).toEqual(['correction-old-message']);
    expect(createRecord).not.toHaveBeenCalled();
    expect(createChatCompletion).not.toHaveBeenCalled();
  });

  it("remove emojis antes de salvar e preparar a resposta para áudio", async () => {
    createChatCompletion.mockResolvedValue({
      content: JSON.stringify({ assistant_reply: "Great 😀 idea 👩🏽‍💻!", corrections: [], words: [] }),
      tokensUsed: 10
    });

    const result = await sendConversationMessage("conv-1", "Hello 👋 there");

    expect(result.userMessage.fields.text).toBe("Hello there");
    expect(result.assistantMessage.fields.text).toBe("Great idea!");
    expect(result.assistantMessage.fields.transcript_text).toBe("Great idea!");
  });

  it("rejeita mensagem composta apenas por emojis", async () => {
    await expect(sendConversationMessage("conv-1", "😀👋")).rejects.toThrow("Mensagem vazia.");
    expect(createRecord).not.toHaveBeenCalled();
  });

  it("keeps legacy and practice messages in the main transcript and excludes teacher messages from AI history", async () => {
    listRecordsWhere.mockImplementation(async (table: string) => {
      if (table === "messages") {
        return [
          { id: "m1", fields: { conversation_id: "conv-1", role: "assistant", text: "Hello!", created_at: "2026-08-01T00:00:00.000Z" } },
          { id: "m2", fields: { conversation_id: "conv-1", role: "user", text: "Hi!", created_at: "2026-08-01T00:00:01.000Z" } },
          { id: "m3", fields: { conversation_id: "conv-1", role: "user", text: "Teacher secret", channel: "teacher", created_at: "2026-08-01T00:00:02.000Z" } }
        ];
      }
      return [];
    });

    const result = await sendConversationMessage("conv-1", "Another message", "client-id-123");

    const historyMessages = createChatCompletion.mock.calls[0][0] as Array<{ content: string }>;
    const historyText = historyMessages.map((message) => message.content).join("\n");
    expect(historyText).toContain("Hello!");
    expect(historyText).toContain("Hi!");
    expect(historyText).not.toContain("Teacher secret");
    expect(result.userMessage.fields.channel).toBe("practice");
  });

  it("opens an empty session with explicit memory boundaries and no invented history", async () => {
    createChatCompletion.mockResolvedValue({ content: "Hello! Let's talk about bookstores.", tokensUsed: 8 });
    await getConversationWithTutorStart("conv-1");
    const [messages, options] = createChatCompletion.mock.calls[0];
    expect(options.operation).toBe("chat.opening");
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatchObject({ role: "system" });
    expect(messages[0].content).toContain("Não invente encontros anteriores");
    expect(messages[1]).toMatchObject({ role: "user" });
    expect(messages[1].content).toContain("No prior messages with this learner are provided");
    expect(messages[1].content).toContain("Do not claim a previous encounter or conversation");
    expect(getTutorContext).toHaveBeenCalledWith(expect.objectContaining({ history: [] }));
    expect(createChatCompletion).toHaveBeenCalledTimes(1);
  });

  it("writes practice channel on user, assistant, opening and quick-action messages", async () => {
    await sendConversationMessage("conv-1", "Hello there", "client-id-456");
    const messagesCreated = createRecord.mock.calls.filter((call) => call[0] === "messages");
    expect(messagesCreated.some((call) => call[1].role === "user" && call[1].channel === "practice")).toBe(true);
    expect(messagesCreated.some((call) => call[1].role === "assistant" && call[1].channel === "practice")).toBe(true);

    createRecord.mockClear();
    listRecordsWhere.mockResolvedValue([]);
    createChatCompletion.mockResolvedValue({ content: "Let's start!", tokensUsed: 5 });
    await getConversationWithTutorStart("conv-1");
    expect(createRecord.mock.calls.some((call) => call[0] === "messages" && call[1].role === "assistant" && call[1].channel === "practice")).toBe(true);

    createRecord.mockClear();
    await runConversationQuickAction("conv-1", "repeat");
    expect(createRecord.mock.calls.some((call) => call[0] === "messages" && call[1].role === "assistant" && call[1].channel === "practice")).toBe(true);
  });
});

describe("interaction mode prompts", () => {
  it('reserves all corrections for the dedicated area in both conversation modes', () => {
    for (const mode of ['conversation', 'simulation'] as const) {
      const prompt = buildStructuredTutorPrompt(null, 'Rotina', '', undefined, mode);
      expect(prompt).toContain('Correções, reformulações e explicações de erros pertencem exclusivamente a corrections');
      expect(prompt).toContain('Nunca inclua em assistant_reply');
      expect(buildTutorSystemPrompt(null, 'Rotina', '', undefined, mode)).not.toContain('dê no máximo uma correção curta');
    }
  });
  it.each(['conversation', 'simulation'] as const)("grounds memory in supplied messages in %s mode without blocking roleplay", (mode) => {
    for (const prompt of [buildTutorSystemPrompt(null, "Bookstore", "", undefined, mode), buildStructuredTutorPrompt(null, "Bookstore", "", undefined, mode)]) {
      expect(prompt).toContain("explicitamente nas mensagens fornecidas");
      expect(prompt).toContain("não comprovam que vocês já conversaram");
      expect(prompt).not.toContain("sem alegar vivências pessoais reais");
    }
  });

  it("keeps conversation rules in the conversation prompt", () => {
    const prompt = buildTutorSystemPrompt(null, "Rotina");
    expect(prompt).toContain("Aja como um professor de conversação presente na conversa, não como entrevistador ou questionário.");
    expect(prompt).toContain("Primeiro reaja ao que o aluno disse");
    expect(prompt).toContain("experiências pessoais dessa persona em primeira pessoa");
    expect(prompt).toContain("Não use emojis");
  });

  it("separates a conversational persona from complementary restaurant roles in both builders", () => {
    for (const build of [buildTutorSystemPrompt, buildStructuredTutorPrompt]) {
      const conversation = build(null, "Livros", "", undefined, "conversation");
      const simulation = build(null, "Estou pedindo comida no restaurante", "", undefined, "simulation");
      expect(conversation).toContain("persona humana natural e coerente");
      expect(conversation).toContain("sem precisar apresentá-las como hipóteses");
      expect(simulation).toContain("ele é o cliente e você o atende");
      expect(simulation).toContain("Não narre as duas partes");
      expect(simulation).not.toContain("persona humana natural e coerente");
    }
  });

  it("keeps the structured conversation partner rules by default", () => {
    const prompt = buildStructuredTutorPrompt(null, "Rotina");
    expect(prompt).toContain("Aja como um professor de conversação presente na conversa, não como entrevistador ou questionário.");
    expect(prompt).toContain("Não use emojis");
  });

  it("makes the simulation prompt stay in a complementary role in both builders", () => {
    const system = buildTutorSystemPrompt(null, "Pedir café na padaria", "", undefined, "simulation");
    const structured = buildStructuredTutorPrompt(null, "Pedir café na padaria", "", undefined, "simulation");
    for (const prompt of [system, structured]) {
      expect(prompt).toContain("Assuma o papel complementar mais plausível para o cenário e permaneça nesse personagem.");
      expect(prompt).toContain("O usuário representa a outra pessoa da situação.");
      expect(prompt).toContain("Não narre as duas partes, não escreva a fala do usuário e não interrompa a cena para dar aula.");
      expect(prompt).toContain("Abra e continue a situação como uma interação real no idioma-alvo.");
      expect(prompt).toContain("sua mensagem ao aluno deve permanecer em personagem");
    }
  });
});

describe("parseLearningAnalysis fallback", () => {
  it.each([["ja", "一緒"], ["zh", "一起"], ["hi", "साथ"], ["es", "juntos"]])("keeps malformed response fallback in %s", (target, phrase) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(parseLearningAnalysis('{"assistant_reply":', target).assistant_reply).toContain(phrase);
    warn.mockRestore();
  });
  it("registra aviso quando a resposta é JSON truncado/inválido", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const analysis = parseLearningAnalysis('{"assistant_reply": "That is a good');

    expect(analysis.assistant_reply).toBe("That makes sense. We can keep exploring this topic together.");
    expect(analysis.corrections).toEqual([]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

 it.each([['es', 'espanhol'], ['en', 'inglês']] as const)('uses %s for correction explanations', (native, name) => {
  const prompt = buildStructuredTutorPrompt(null, 'Rotina', '', undefined, 'conversation', native);
  expect(prompt).toContain(`todo campo explanation de corrections deve estar somente em ${name}`);
  expect(prompt).not.toContain('explicação curta em português');
});
