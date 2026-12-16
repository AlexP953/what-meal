import { Capacitor, type PermissionState } from "@capacitor/core";
import { LocalNotifications, type LocalNotificationSchema } from "@capacitor/local-notifications";
import { Preferences } from "@capacitor/preferences";

export const reminderMeals = [
  { type: "breakfast", label: "Desayuno", time: "08:45", id: 83001, title: "Hora de desayunar" },
  { type: "lunch", label: "Comida", time: "14:30", id: 83002, title: "Hora de comer" },
  { type: "dinner", label: "Cena", time: "21:00", id: 83003, title: "Hora de cenar" },
] as const;
export type ReminderMeal = typeof reminderMeals[number]["type"];
export type ReminderSettings = { enabled: boolean; meals: Record<ReminderMeal, { enabled: boolean; time: string }> };
type Store = { version: 1; activeUser?: string; accounts: { userId: string; settings: ReminderSettings }[] };
const storageKey = "whatmeal.meal-reminders.v1";
const testId = 83004;
const channelId = "whatmeal-meals";
let work: Promise<unknown> = Promise.resolve();

export function defaultReminderSettings(): ReminderSettings {
  return { enabled: false, meals: {
    breakfast: { enabled: true, time: "08:45" }, lunch: { enabled: true, time: "14:30" }, dinner: { enabled: true, time: "21:00" },
  } };
}

export function remindersAvailability(): "ready" | "web" | "update" {
  if (!Capacitor.isNativePlatform()) return "web";
  return Capacitor.isPluginAvailable("LocalNotifications") && Capacitor.isPluginAvailable("Preferences") ? "ready" : "update";
}

export function validReminderSettings(value: unknown): value is ReminderSettings {
  if (!value || typeof value !== "object") return false;
  const settings = value as ReminderSettings;
  return typeof settings.enabled === "boolean" && reminderMeals.every(({ type }) =>
    typeof settings.meals?.[type]?.enabled === "boolean" && typeof settings.meals[type].time === "string" &&
    /^([01]\d|2[0-3]):[0-5]\d$/.test(settings.meals[type].time));
}

function exclusive<T>(job: () => Promise<T>): Promise<T> {
  const next = work.then(job, job);
  work = next.catch(() => {});
  return next;
}

async function readStore(): Promise<Store> {
  const { value } = await Preferences.get({ key: storageKey });
  try {
    const data = JSON.parse(value ?? "null");
    if (data?.version === 1 && Array.isArray(data.accounts) && data.accounts.every((account: Store["accounts"][number]) =>
      account && typeof account.userId === "string" && validReminderSettings(account.settings))) {
      return { version: 1, activeUser: typeof data.activeUser === "string" ? data.activeUser : undefined, accounts: data.accounts };
    }
  } catch { /* Missing or damaged settings start disabled. */ }
  return { version: 1, accounts: [] };
}

const settingsFor = (store: Store, userId: string) => store.accounts.find(account => account.userId === userId)?.settings ?? defaultReminderSettings();

export function mealReminderNotifications(settings: ReminderSettings): LocalNotificationSchema[] {
  if (!settings.enabled) return [];
  return reminderMeals.filter(({ type }) => settings.meals[type].enabled).map(meal => {
    const [hour, minute] = settings.meals[meal.type].time.split(":").map(Number);
    return { id: meal.id, title: meal.title, body: "Registra tu comida en WhatMeal y anota cómo te sienta.",
      sound: "default", channelId, extra: { kind: "meal-reminder", mealType: meal.type },
      schedule: { on: { hour, minute, second: 0 }, repeats: true, allowWhileIdle: true } };
  });
}

async function canSchedule(): Promise<boolean> {
  if ((await LocalNotifications.checkPermissions()).display !== "granted") return false;
  return Capacitor.getPlatform() !== "android" || (await LocalNotifications.checkExactNotificationSetting()).exact_alarm === "granted";
}

async function replaceScheduled(store: Store, includeTest = false) {
  await LocalNotifications.cancel({ notifications: [
    ...reminderMeals.map(({ id }) => ({ id })), ...(includeTest ? [{ id: testId }] : []),
  ] });
  const notifications = store.activeUser ? mealReminderNotifications(settingsFor(store, store.activeUser)) : [];
  if (notifications.length && await canSchedule()) {
    if (Capacitor.getPlatform() === "android") await LocalNotifications.createChannel({ id: channelId, name: "Recordatorios de comidas", importance: 4, visibility: 1 });
    const result = await LocalNotifications.schedule({ notifications });
    if (result.warning) throw new Error("Revisa el permiso de alarmas y recordatorios en los ajustes del dispositivo.");
  }
}

async function commit(previous: Store, next: Store) {
  try {
    await replaceScheduled(next, !next.activeUser || next.activeUser !== previous.activeUser);
    await Preferences.set({ key: storageKey, value: JSON.stringify(next) });
  } catch {
    try { await replaceScheduled(previous, true); }
    catch { throw new Error("No pudimos restaurar tus avisos. Revisa y vuelve a guardar los recordatorios."); }
    throw new Error("No se pudieron guardar los recordatorios. Inténtalo de nuevo.");
  }
}

export async function readReminderState(userId: string) {
  if (remindersAvailability() !== "ready") throw new Error("Actualiza la app para usar recordatorios.");
  return exclusive(async () => ({ settings: settingsFor(await readStore(), userId),
    permission: (await LocalNotifications.checkPermissions()).display,
    exact: Capacitor.getPlatform() !== "android" || (await LocalNotifications.checkExactNotificationSetting()).exact_alarm === "granted",
  }));
}

export async function saveReminders(userId: string, settings: ReminderSettings) {
  if (remindersAvailability() !== "ready") throw new Error("Actualiza la app para usar recordatorios.");
  if (!validReminderSettings(settings)) throw new Error("Comprueba las horas de los recordatorios.");
  if (settings.enabled && !mealReminderNotifications(settings).length) throw new Error("Activa al menos una comida para recibir recordatorios.");
  const saved = structuredClone(settings);
  return exclusive(async () => {
    if (saved.enabled) {
      let permission: PermissionState = (await LocalNotifications.checkPermissions()).display;
      if (permission !== "granted" && permission !== "denied") permission = (await LocalNotifications.requestPermissions()).display;
      if (permission !== "granted") throw new Error("Permite las notificaciones de WhatMeal en los ajustes del dispositivo para activar los avisos.");
      if (!await canSchedule()) throw new Error("Permite las alarmas y recordatorios en los ajustes del dispositivo para usar las horas elegidas.");
    }
    const previous = await readStore();
    const next: Store = { version: 1, activeUser: saved.enabled ? userId : undefined,
      accounts: [...previous.accounts.filter(account => account.userId !== userId), { userId, settings: saved }],
    };
    await commit(previous, next);
  });
}

export async function resumeReminders(userId: string) {
  if (remindersAvailability() !== "ready") return;
  return exclusive(async () => {
    const previous = await readStore();
    const next: Store = { ...previous, activeUser: settingsFor(previous, userId).enabled ? userId : undefined };
    await commit(previous, next);
  });
}

export async function pauseReminders(userId?: string, forget = false) {
  if (remindersAvailability() !== "ready") return;
  return exclusive(async () => {
    const previous = await readStore();
    const next: Store = { ...previous,
      activeUser: !userId || previous.activeUser === userId ? undefined : previous.activeUser,
      accounts: forget ? previous.accounts.filter(account => account.userId !== userId) : previous.accounts,
    };
    // Logout/deletion must never restore notices if saving the paused state fails.
    await replaceScheduled(next, true);
    await Preferences.set({ key: storageKey, value: JSON.stringify(next) });
  });
}

export async function sendReminderTest(userId: string) {
  if (remindersAvailability() !== "ready") throw new Error("Actualiza la app para usar recordatorios.");
  return exclusive(async () => {
    const store = await readStore();
    if (store.activeUser !== userId || !settingsFor(store, userId).enabled || !await canSchedule()) {
      throw new Error("Activa y guarda los recordatorios antes de enviar una prueba.");
    }
    await LocalNotifications.cancel({ notifications: [{ id: testId }] });
    const result = await LocalNotifications.schedule({ notifications: [{ id: testId, title: "WhatMeal", body: "¡Listo! Tus recordatorios de comidas ya pueden avisarte.",
      sound: "default", channelId, schedule: { at: new Date(Date.now() + 5000), allowWhileIdle: true },
    }] });
    if (result.warning) throw new Error("Revisa el permiso de alarmas y recordatorios en los ajustes del dispositivo.");
  });
}

export async function allowExactReminders() {
  if (remindersAvailability() === "ready" && Capacitor.getPlatform() === "android") await LocalNotifications.changeExactNotificationSetting();
}
