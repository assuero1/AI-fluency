import { interfaceLocaleFor, translateUi } from "@talkito/contracts";
import { learningScopeController } from "../api/query-keys";
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { buildDailyReminderTrigger, REMINDER_CHANNEL_ID } from './contract';
import { localDayStamp, shouldScheduleReminder } from './policy';

function reminderOwner() { return learningScopeController.getSnapshot().scope?.userId ?? null; }
function reminderLocale() { return interfaceLocaleFor(learningScopeController.getSnapshot().scope?.nativeLanguageCode ?? 'pt-BR'); }

const REMINDER_IDENTIFIER_KEY = '@talkito/daily-reminder-id';
const REMINDER_HOUR_KEY = '@talkito/daily-reminder-hour';
const REMINDER_PRACTICE_KEY = '@talkito/daily-reminder-practice';
let handlerConfigured = false;

export type ReminderScheduleStatus = 'disabled' | 'scheduled' | 'permission-denied';

export function configureNotificationPresentation() {
  if (handlerConfigured) return;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldPlaySound: true,
      shouldSetBadge: false,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
  handlerConfigured = true;
}

async function createAndroidChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(REMINDER_CHANNEL_ID, {
    name: translateUi(reminderLocale(), 'notification.channel'),
    description: translateUi(reminderLocale(), 'notification.channelDescription'),
    importance: Notifications.AndroidImportance.DEFAULT,
    vibrationPattern: [0, 250, 150, 250],
    lightColor: '#58CC02',
  });
}

function permissionGranted(permission: Notifications.NotificationPermissionsStatus) {
  return permission.granted || permission.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
}

async function ensurePermission(requestPermission: boolean) {
  await createAndroidChannel();
  let permission = await Notifications.getPermissionsAsync();
  if (!permissionGranted(permission) && requestPermission) {
    permission = await Notifications.requestPermissionsAsync();
  }
  return permissionGranted(permission);
}

async function cancelScheduledReminder() {
  const identifier = await AsyncStorage.getItem(REMINDER_IDENTIFIER_KEY);
  if (identifier) await Notifications.cancelScheduledNotificationAsync(identifier);
  await AsyncStorage.removeItem(REMINDER_IDENTIFIER_KEY);
}

export async function cancelDailyReminder() {
  await cancelScheduledReminder();
  await AsyncStorage.removeItem(REMINDER_HOUR_KEY);
  await AsyncStorage.removeItem(REMINDER_PRACTICE_KEY);
}

export async function scheduleDailyReminder(hour: number, requestPermission: boolean): Promise<ReminderScheduleStatus> {
  if (!(await ensurePermission(requestPermission))) return 'permission-denied';
  await cancelScheduledReminder();
  const identifier = await Notifications.scheduleNotificationAsync({
    content: {
      title: translateUi(reminderLocale(), 'notification.title'),
      body: translateUi(reminderLocale(), 'notification.body'),
      sound: 'default',
      data: { route: '/home', kind: 'daily-practice-reminder' },
    },
    trigger: buildDailyReminderTrigger(hour),
  });
  await AsyncStorage.multiSet([
    [REMINDER_IDENTIFIER_KEY, identifier],
    [REMINDER_HOUR_KEY, String(hour)],
  ]);
  return 'scheduled';
}

export async function restoreDailyReminder(hour: number | null): Promise<ReminderScheduleStatus> {
  if (hour === null) {
    await cancelDailyReminder();
    return 'disabled';
  }
  const storedPractice = await AsyncStorage.getItem(REMINDER_PRACTICE_KEY);
  if (storedPractice) {
    let practice: { practicedToday: boolean; day: string } | null = null;
    try {
      const parsed: unknown = JSON.parse(storedPractice);
      if (parsed && typeof parsed === 'object' && 'practicedToday' in parsed && typeof parsed.practicedToday === 'boolean' && 'day' in parsed && typeof parsed.day === 'string' && 'ownerId' in parsed && typeof parsed.ownerId === 'string' && parsed.ownerId === reminderOwner()) practice = { practicedToday: parsed.practicedToday, day: parsed.day };
    } catch { /* Invalid local cache does not prevent restoring the preference. */ }
    if (practice && !shouldScheduleReminder(practice, localDayStamp())) {
      await cancelScheduledReminder();
      await AsyncStorage.setItem(REMINDER_HOUR_KEY, String(hour));
      return 'disabled';
    }
  }
  return scheduleDailyReminder(hour, false);
}

export async function syncDailyReminderForPractice(practicedToday: boolean, day = localDayStamp()): Promise<ReminderScheduleStatus> {
  await AsyncStorage.setItem(REMINDER_PRACTICE_KEY, JSON.stringify({ ownerId: reminderOwner(), practicedToday, day }));
  const today = localDayStamp();
  if (!shouldScheduleReminder({ practicedToday, day }, today)) {
    await cancelScheduledReminder();
    return 'disabled';
  }
  const [hourValue, identifier] = await AsyncStorage.multiGet([REMINDER_HOUR_KEY, REMINDER_IDENTIFIER_KEY]);
  const hour = Number(hourValue[1]);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return 'disabled';
  if (identifier[1]) return 'scheduled';
  return scheduleDailyReminder(hour, false);
}

export async function sendTestReminder(): Promise<ReminderScheduleStatus> {
  if (!(await ensurePermission(true))) return 'permission-denied';
  await Notifications.scheduleNotificationAsync({
    content: {
      title: translateUi(reminderLocale(), 'notification.testTitle'),
      body: translateUi(reminderLocale(), 'notification.testBody'),
      sound: 'default',
      data: { route: '/home', kind: 'reminder-test' },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
      channelId: REMINDER_CHANNEL_ID,
      seconds: 3,
    },
  });
  return 'scheduled';
}
