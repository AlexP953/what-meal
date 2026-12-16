import { beforeEach, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  platform: "ios", available: true, permission: "granted", exact: "granted", value: null as string | null,
  pending: new Map<number, Record<string, unknown>>(),
  get: vi.fn(), set: vi.fn(), cancel: vi.fn(), schedule: vi.fn(), request: vi.fn(), channel: vi.fn(), exactSettings: vi.fn(),
}));
vi.mock("@capacitor/core", () => ({ Capacitor: {
  isNativePlatform: () => native.platform !== "web", getPlatform: () => native.platform, isPluginAvailable: () => native.available,
} }));
vi.mock("@capacitor/preferences", () => ({ Preferences: { get: native.get, set: native.set } }));
vi.mock("@capacitor/local-notifications", () => ({ LocalNotifications: {
  checkPermissions: async () => ({ display: native.permission }), requestPermissions: native.request,
  checkExactNotificationSetting: async () => ({ exact_alarm: native.exact }), changeExactNotificationSetting: native.exactSettings,
  cancel: native.cancel, schedule: native.schedule, createChannel: native.channel,
} }));
import { defaultReminderSettings, validReminderSettings, remindersAvailability, saveReminders, readReminderState, resumeReminders, pauseReminders, sendReminderTest, allowExactReminders } from "@/app/meals/local-reminders";

const enabled = () => ({ ...defaultReminderSettings(), enabled: true });
const managedIds = () => [...native.pending.keys()].filter(id => id >= 83001 && id <= 83004).sort();
beforeEach(() => {
  vi.resetAllMocks();native.platform = "ios";native.available = true;native.permission = "granted";native.exact = "granted";
  native.value = null;native.pending.clear();native.pending.set(99999, { title: "Unrelated" });
  native.get.mockImplementation(async () => ({ value: native.value }));
  native.set.mockImplementation(async ({ value }: { value: string }) => { native.value = value; });
  native.cancel.mockImplementation(async ({ notifications }: { notifications: { id: number }[] }) => { notifications.forEach(({ id }) => native.pending.delete(id)); });
  native.schedule.mockImplementation(async ({ notifications }: { notifications: (Record<string, unknown> & { id: number })[] }) => {
    notifications.forEach(notification => native.pending.set(notification.id, notification));
    return { notifications: notifications.map(({ id }) => ({ id })) };
  });
  native.request.mockImplementation(async () => { native.permission = "granted";return { display: "granted" }; });
});

it("starts disabled with the requested three daily times", async () => {
  const { settings } = await readReminderState("alice");
  expect(settings).toEqual({ enabled: false, meals: {
    breakfast: { enabled: true, time: "08:45" }, lunch: { enabled: true, time: "14:30" }, dinner: { enabled: true, time: "21:00" },
  } });
  expect(native.request).not.toHaveBeenCalled();expect(native.schedule).not.toHaveBeenCalled();
});

it("asks permission only on activation and schedules repeating local calendar times", async () => {
  native.permission = "prompt";
  await saveReminders("alice", enabled());
  expect(native.request).toHaveBeenCalledTimes(1);
  expect(native.schedule.mock.calls[0][0].notifications.map((n: { schedule: unknown }) => n.schedule)).toEqual([
    { on: { hour: 8, minute: 45, second: 0 }, repeats: true, allowWhileIdle: true },
    { on: { hour: 14, minute: 30, second: 0 }, repeats: true, allowWhileIdle: true },
    { on: { hour: 21, minute: 0, second: 0 }, repeats: true, allowWhileIdle: true },
  ]);
  expect(managedIds()).toEqual([83001, 83002, 83003]);expect(native.pending.has(99999)).toBe(true);
});

it("replaces changed hours and disabled meals without duplicates", async () => {
  await saveReminders("alice", enabled());
  const settings = enabled();settings.meals.breakfast.time = "00:05";settings.meals.lunch.enabled = false;
  await saveReminders("alice", settings);await saveReminders("alice", settings);
  expect(managedIds()).toEqual([83001, 83003]);
  expect(native.pending.get(83001)?.schedule).toMatchObject({ on: { hour: 0, minute: 5, second: 0 } });
  expect((await readReminderState("alice")).settings).toEqual(settings);
});

it("deactivates all pending meal and test notices without requesting permission", async () => {
  await saveReminders("alice", enabled());await sendReminderTest("alice");
  native.permission = "denied";
  await saveReminders("alice", defaultReminderSettings());
  expect(managedIds()).toEqual([]);expect(native.request).not.toHaveBeenCalled();expect(native.pending.has(99999)).toBe(true);
});

it("validates stored hours and rejects activation with no meals before touching native state", async () => {
  for (const time of ["24:00", "12:60", "8:45", "", "09:30:20"]) {
    const settings = enabled();settings.meals.breakfast.time = time;
    expect(validReminderSettings(settings)).toBe(false);
    await expect(saveReminders("alice", settings)).rejects.toThrow("horas");
  }
  const settings = enabled();Object.values(settings.meals).forEach(meal => {meal.enabled = false;});
  await expect(saveReminders("alice", settings)).rejects.toThrow("al menos una");
  expect(native.cancel).not.toHaveBeenCalled();expect(native.request).not.toHaveBeenCalled();
});

it("preserves the previous schedule when permission is denied", async () => {
  await saveReminders("alice", enabled());native.cancel.mockClear();
  native.permission = "denied";
  await expect(saveReminders("alice", enabled())).rejects.toThrow("Permite las notificaciones");
  expect(native.request).not.toHaveBeenCalled();expect(native.cancel).not.toHaveBeenCalled();
  expect(managedIds()).toEqual([83001,83002,83003]);
});

it("does not ask again when a permission request is refused", async () => {
  native.permission = "prompt";native.request.mockImplementationOnce(async () => ({ display: "denied" }));
  await expect(saveReminders("alice", enabled())).rejects.toThrow("Permite las notificaciones");
  native.permission = "denied";
  await expect(saveReminders("alice", enabled())).rejects.toThrow("Permite las notificaciones");
  expect(native.request).toHaveBeenCalledTimes(1);
  expect(native.cancel).not.toHaveBeenCalled();expect(native.set).not.toHaveBeenCalled();
});

it("restores saved settings on launch and clears schedules if system permission was revoked", async () => {
  await saveReminders("alice", enabled());native.pending.delete(83001);
  await resumeReminders("alice");expect(managedIds()).toEqual([83001,83002,83003]);
  native.permission = "denied";await resumeReminders("alice");
  expect(managedIds()).toEqual([]);expect(native.request).not.toHaveBeenCalled();
  expect((await readReminderState("alice")).settings.enabled).toBe(true);
});

it("keeps accounts separate and pauses another account's reminders when switching", async () => {
  const alice = enabled();alice.meals.dinner.time = "22:15";await saveReminders("alice", alice);
  await resumeReminders("bob");expect(managedIds()).toEqual([]);
  expect((await readReminderState("bob")).settings.enabled).toBe(false);
  await saveReminders("bob", enabled());await resumeReminders("alice");
  expect(native.pending.get(83003)?.schedule).toMatchObject({ on: { hour: 22, minute: 15 } });
});

it("pauses on logout, restores on login and forgets the deleted account's preferences", async () => {
  await saveReminders("alice", enabled());await pauseReminders("alice");
  expect(managedIds()).toEqual([]);expect((await readReminderState("alice")).settings.enabled).toBe(true);
  await resumeReminders("alice");expect(managedIds()).toEqual([83001,83002,83003]);
  await pauseReminders("alice", true);expect(managedIds()).toEqual([]);
  expect((await readReminderState("alice")).settings).toEqual(defaultReminderSettings());
});

it("rolls back partial native scheduling failures to the last saved times", async () => {
  await saveReminders("alice", enabled());
  const changed = enabled();changed.meals.dinner.time = "23:59";
  native.schedule.mockImplementationOnce(async () => {native.pending.set(83001, {id:83001});throw new Error("native-failure");});
  await expect(saveReminders("alice", changed)).rejects.toThrow("No se pudieron guardar");
  expect(managedIds()).toEqual([83001,83002,83003]);
  expect(native.pending.get(83003)?.schedule).toMatchObject({ on: { hour: 21, minute: 0 } });
  expect((await readReminderState("alice")).settings).toEqual(enabled());
});

it("restores the original schedule when native preference persistence fails", async () => {
  await saveReminders("alice", enabled());native.set.mockRejectedValueOnce(new Error("storage"));
  await expect(saveReminders("alice", defaultReminderSettings())).rejects.toThrow("No se pudieron guardar");
  expect(managedIds()).toEqual([83001,83002,83003]);
});

it("keeps notices stopped when logout cannot persist its paused state", async () => {
  await saveReminders("alice", enabled());await sendReminderTest("alice");
  native.set.mockRejectedValueOnce(new Error("storage"));
  await expect(pauseReminders("alice")).rejects.toThrow("storage");
  expect(managedIds()).toEqual([]);
});

it("serializes a save followed by logout so no stale save reactivates notices", async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => {release = resolve;});
  const normal = native.schedule.getMockImplementation()!;
  native.schedule.mockImplementationOnce(async options => {await gate;return normal(options);});
  const saved = saveReminders("alice", enabled());const paused = pauseReminders("alice");release();
  await Promise.all([saved, paused]);expect(managedIds()).toEqual([]);
});

it("sends a single five-second test only after activation", async () => {
  await expect(sendReminderTest("alice")).rejects.toThrow("Activa y guarda");
  await saveReminders("alice", enabled());const before = Date.now();
  await sendReminderTest("alice");await sendReminderTest("alice");
  const schedule = native.pending.get(83004)?.schedule as { at: Date; repeats?: boolean };
  expect(schedule.at.getTime()).toBeGreaterThanOrEqual(before+5000);expect(schedule.at.getTime()).toBeLessThan(Date.now()+5100);
  expect(schedule.repeats).toBeUndefined();expect(managedIds()).toEqual([83001,83002,83003,83004]);
});

it("handles Android exact-alarm permission and creates a named channel", async () => {
  native.platform = "android";native.exact = "denied";
  await expect(saveReminders("alice", enabled())).rejects.toThrow("alarmas y recordatorios");
  expect(native.cancel).not.toHaveBeenCalled();expect((await readReminderState("alice")).exact).toBe(false);
  await allowExactReminders();expect(native.exactSettings).toHaveBeenCalledOnce();
  native.exact = "granted";await saveReminders("alice", enabled());
  expect(native.channel).toHaveBeenCalledWith(expect.objectContaining({id:"whatmeal-meals",name:"Recordatorios de comidas"}));
});

it("treats native inexact-alarm warnings as a failed update and restores the previous schedule", async () => {
  await saveReminders("alice", enabled());
  native.schedule.mockResolvedValueOnce({notifications:[],warning:{code:"OS-PLUG-LNOT-0017"}});
  await expect(saveReminders("alice", enabled())).rejects.toThrow("No se pudieron guardar");
  expect(managedIds()).toEqual([83001,83002,83003]);
});

it("keeps the web and older native packages away from unsupported bridge calls", async () => {
  native.platform = "web";expect(remindersAvailability()).toBe("web");
  await resumeReminders("alice");await pauseReminders();
  native.platform = "ios";native.available = false;expect(remindersAvailability()).toBe("update");
  await expect(saveReminders("alice", enabled())).rejects.toThrow("Actualiza");
  expect(native.get).not.toHaveBeenCalled();expect(native.schedule).not.toHaveBeenCalled();
});

it("recovers damaged preferences with disabled defaults and removes only managed schedules", async () => {
  native.value = "invalid-json";native.pending.set(83001, {id:83001});
  await resumeReminders("alice");
  expect(managedIds()).toEqual([]);expect(native.pending.has(99999)).toBe(true);
  expect((await readReminderState("alice")).settings).toEqual(defaultReminderSettings());
});
