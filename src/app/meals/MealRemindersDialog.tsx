"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { XMarkIcon } from "@heroicons/react/24/outline";
import DiaryDialog from "./DiaryDialog";
import type { DiaryDraft } from "./diary-draft";
import { allowExactReminders, defaultReminderSettings, readReminderState, reminderMeals, remindersAvailability, saveReminders, sendReminderTest, type ReminderSettings } from "./local-reminders";

export default function MealRemindersDialog({ userId, initialDraft, captureRef, onClose, getFallbackFocus }: {
  userId: string;
  initialDraft?: ReminderSettings;
  captureRef: RefObject<(() => DiaryDraft) | null>;
  onClose: () => void;
  getFallbackFocus: () => HTMLElement | null;
}) {
  const [settings, setSettings] = useState(initialDraft ?? defaultReminderSettings);
  const [state, setState] = useState<Awaited<ReturnType<typeof readReminderState>>>();
  const [availability, setAvailability] = useState<ReturnType<typeof remindersAvailability>>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ error?: boolean; message: string }>();
  const lifetime = useRef(true);
  const feedbackRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (feedback) feedbackRef.current?.scrollIntoView({ block: "nearest" });
  }, [feedback]);

  useEffect(() => {
    lifetime.current = true;
    async function load() {
      const available = remindersAvailability();
      if (!lifetime.current) return;
      setAvailability(available);
      try {
        if (available === "ready") {
          const next = await readReminderState(userId);
          if (!lifetime.current) return;
          setState(next);
          if (!initialDraft) setSettings(next.settings);
        }
      } catch { if (lifetime.current) setFeedback({ error: true, message: "No se pudieron cargar tus recordatorios. Cierra y vuelve a intentarlo." }); }
      finally { if (lifetime.current) setLoading(false); }
    }
    void load();
    return () => { lifetime.current = false; };
  }, [userId, initialDraft]);

  useLayoutEffect(() => {
    if (loading || availability !== "ready") return;
    const capture = (): DiaryDraft => ({ kind: "reminders", settings });
    captureRef.current = capture;
    return () => { if (captureRef.current === capture) captureRef.current = null; };
  }, [settings, loading, availability, captureRef]);

  async function run(action: "save" | "test" | "exact") {
    if (saving || !state) return;
    setSaving(true);setFeedback(undefined);
    try {
      if (action === "exact") await allowExactReminders();
      else if (action === "test") await sendReminderTest(userId);
      else await saveReminders(userId, settings);
      const next = await readReminderState(userId);
      if (!lifetime.current) return;
      setState(next);
      setFeedback({ message: action === "test" ? "Recibirás un aviso de prueba en 5 segundos. Puedes bloquear el móvil para comprobarlo."
        : action === "exact" ? "Comprueba el permiso y guarda los recordatorios."
          : settings.enabled ? "Recordatorios guardados. Te avisaremos cada día a las horas elegidas." : "Recordatorios desactivados." });
    } catch (error) {
      if (lifetime.current) setFeedback({ error: true, message: error instanceof Error ? error.message : "No se pudieron actualizar los recordatorios." });
    } finally { if (lifetime.current) setSaving(false); }
  }

  return (
    <DiaryDialog titleId="meal-reminders-title" descriptionId="meal-reminders-description" submitting={saving} onClose={onClose} getFallbackFocus={getFallbackFocus}>
      <div className="dialog-header">
        <h2 id="meal-reminders-title" className="app-title">Recordatorios</h2>
        <button type="button" className="app-button dialog-icon" aria-label="Cerrar recordatorios" onClick={onClose} disabled={saving}>
          <XMarkIcon aria-hidden="true" className="h-5 w-5" />
        </button>
      </div>
      <p id="meal-reminders-description" className="app-muted">Un aviso para registrar tus comidas, cada día a la hora local de este dispositivo.</p>
      {loading ? <div role="status" className="reminders-loading"><span className="session-loading-spinner" aria-hidden="true" /><span className="sr-only">Cargando recordatorios…</span></div> : availability !== "ready" ? (
        <p className="app-feedback mt-4">{availability === "update"
          ? "Instala la versión más reciente de la app para activar los recordatorios."
          : "Abre WhatMeal en la app de iPhone o Android para activar los recordatorios en tu móvil."}</p>
      ) : <form className="app-form" onSubmit={event => {event.preventDefault();void run("save");}}>
        <label className="reminders-toggle">
          <input type="checkbox" checked={settings.enabled} disabled={saving || !state} onChange={event => setSettings(current => ({ ...current, enabled: event.target.checked }))} />
          Activar recordatorios diarios
        </label>
        <fieldset className="reminders-meals" disabled={saving || !state}>
          <legend className="sr-only">Comidas y horarios</legend>
          {reminderMeals.map(meal => <div key={meal.type} className="reminder-meal">
            <label className="reminders-toggle">
              <input type="checkbox" checked={settings.meals[meal.type].enabled} onChange={event => setSettings(current => ({...current, meals: {...current.meals, [meal.type]: {...current.meals[meal.type], enabled: event.target.checked}}}))} />
              {meal.label}
            </label>
            <label>
              <span className="sr-only">Hora de {meal.label.toLowerCase()}</span>
              <input className="app-field reminder-time" type="time" step="60" required value={settings.meals[meal.type].time} onChange={event => setSettings(current => ({...current, meals: {...current.meals, [meal.type]: {...current.meals[meal.type], time: event.target.value}}}))} />
            </label>
          </div>)}
        </fieldset>
        {state?.permission === "denied" && <p className="app-feedback">Las notificaciones están desactivadas en el sistema. Permítelas en Ajustes → Notificaciones → WhatMeal y vuelve a guardar.</p>}
        {state && !state.exact && <div className="app-feedback">
          <p>Permite las alarmas y recordatorios para recibir los avisos a la hora elegida.</p>
          <button type="button" className="app-link" disabled={saving} onClick={() => void run("exact")}>Permitir horarios exactos</button>
        </div>}
        <p className="app-muted text-sm">Tus horarios se guardan para tu cuenta en este dispositivo. Al cerrar sesión se pausan; al volver a entrar se recuperan.</p>
        <div className="reminders-actions">
          <button type="submit" className="app-button app-button-primary" disabled={saving || !state}>{saving ? "Guardando…" : "Guardar recordatorios"}</button>
          <button type="button" className="app-button" disabled={saving || !state?.settings.enabled || state.permission !== "granted" || !state.exact} onClick={() => void run("test")}>Enviar prueba</button>
        </div>
      </form>}
      {feedback && <p ref={feedbackRef} role={feedback.error ? "alert" : "status"} className={`app-feedback mt-4${feedback.error ? " app-error" : ""}`}>{feedback.message}</p>}
    </DiaryDialog>
  );
}
