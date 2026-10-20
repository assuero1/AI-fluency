/** Existing fixtures use spelling IDs; expand them to the occurrence IDs the model receives. */
export function contextualVocabularyAiFixture<T extends { content: string }>(response: T, messages: Array<{ content: string }>): T {
  const prompt = messages.at(-1)?.content ?? '';
  const marker = prompt.lastIndexOf('Itens: ');
  if (marker < 0) return response;
  try {
    const items = JSON.parse(prompt.slice(marker + 7)) as Array<{ id: string }>;
    const values = JSON.parse(response.content) as Array<{ id: string }>;
    if (!Array.isArray(values)) return response;
    return { ...response, content: JSON.stringify(items.flatMap(item => {
      const contextual = item.id.startsWith('occ:') ? JSON.parse(item.id.slice(4)) as string[] : null;
      const matching = values.find(value => value.id === item.id || contextual && value.id === `${contextual[1]}:${contextual[2]}`);
      return matching ? [{ ...matching, id: item.id }] : [];
    })) };
  } catch { return response; }
}
