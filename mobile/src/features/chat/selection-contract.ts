export function buildSelectionExplanation(selectedText: string, context: string, language = 'auto') {
  const cleanContext = context.trim().slice(0, 900);
  const cleanSelection = selectedText.trim();
  if (cleanSelection && !cleanContext.includes(cleanSelection)) return null;
  return {
    text: (cleanSelection || cleanContext).slice(0, 300),
    context: cleanContext,
    language,
  };
}
