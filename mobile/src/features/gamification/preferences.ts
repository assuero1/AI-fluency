import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { normalizeFeedbackPreferences, type FeedbackPreferences } from '@talkito/contracts';

const STORAGE_KEY = 'talkito:feedback-preferences';
let current = normalizeFeedbackPreferences(null);
let loaded = false;
const listeners = new Set<(value: FeedbackPreferences) => void>();

function emit(value: FeedbackPreferences) {
  current = value;
  listeners.forEach((listener) => listener(value));
}

export async function loadFeedbackPreferences() {
  if (loaded) return current;
  try {
    emit(normalizeFeedbackPreferences(JSON.parse((await AsyncStorage.getItem(STORAGE_KEY)) ?? 'null')));
  } catch {
    emit(normalizeFeedbackPreferences(null));
  }
  loaded = true;
  return current;
}

export async function saveFeedbackPreferences(next: Partial<FeedbackPreferences>) {
  const value = normalizeFeedbackPreferences({ ...current, ...next });
  loaded = true;
  emit(value);
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(value));
  return value;
}

export async function clearFeedbackPreferences() {
  loaded = false;
  emit(normalizeFeedbackPreferences(null));
  await AsyncStorage.removeItem(STORAGE_KEY);
}

export function useFeedbackPreferences() {
  const [value, setValue] = useState(current);
  useEffect(() => {
    listeners.add(setValue);
    void loadFeedbackPreferences();
    return () => { listeners.delete(setValue); };
  }, []);
  return { preferences: value, save: saveFeedbackPreferences };
}
