"use client";

import { useEffect, useRef, useState } from "react";
import { XMarkIcon } from "@heroicons/react/24/outline";
import DiaryDialog from "./DiaryDialog";
import { newPasswordError, PASSWORD_MIN_LENGTH } from "@/shared/password";

type AccountSettings = { email: string; name: string };

export default function AccountSettingsDialog({
  userId,
  onClose,
  onRequestDelete,
  onPasswordChanged,
  getFallbackFocus,
}: {
  userId: string;
  onClose: () => void;
  onRequestDelete: () => void;
  onPasswordChanged: () => void;
  getFallbackFocus: () => HTMLElement | null;
}) {
  const [account, setAccount] = useState<AccountSettings>();
  const [form, setForm] = useState<AccountSettings>({ email: "", name: "" });
  const [password, setPassword] = useState("");
  const [passwordConfirmation, setPasswordConfirmation] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: "success" | "error"; message: string }>();
  const emailField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function loadAccount() {
      try {
        const response = await fetch(`/api/users/${encodeURIComponent(userId)}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) throw new Error("account-load");
        const data = await response.json();
        const next = {
          email: typeof data?.user?.email === "string" ? data.user.email : "",
          name: typeof data?.user?.name === "string" ? data.user.name : "",
        };
        setAccount(next);
        setForm(next);
      } catch {
        if (!controller.signal.aborted) setFeedback({ kind: "error", message: "No se pudieron cargar tus datos." });
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void loadAccount();
    return () => controller.abort();
  }, [userId]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!account || saving) return;
    const email = form.email.trim().toLowerCase();
    const name = form.name.trim();
    const body: Record<string, string> = {};
    if (email !== account.email) body.email = email;
    if (name !== account.name && name) body.name = name;
    if (password) {
      const passwordError = newPasswordError(password);
      if (passwordError) {
        setFeedback({ kind: "error", message: passwordError });
        return;
      }
      if (password !== passwordConfirmation) {
        setFeedback({ kind: "error", message: "Las contraseñas no coinciden." });
        return;
      }
      body.password = password;
    }
    if (!Object.keys(body).length) {
      setFeedback({ kind: "error", message: "No hay cambios que guardar." });
      return;
    }

    setSaving(true);
    setFeedback(undefined);
    try {
      const response = await fetch(`/api/users/${encodeURIComponent(userId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => undefined);
      if (!response.ok) {
        const message = response.status === 409
          ? "Ese correo ya está registrado."
          : response.status === 401
            ? "Tu sesión ha caducado."
            : "No se pudieron guardar los cambios.";
        throw new Error(message);
      }

      const next = {
        email: typeof data?.email === "string" ? data.email : email,
        name: typeof data?.name === "string" ? data.name : name,
      };
      const changedPassword = Boolean(body.password);
      setAccount(next);
      setForm(next);
      setPassword("");
      setPasswordConfirmation("");
      if (changedPassword) {
        setFeedback({ kind: "success", message: "Contraseña actualizada. Vuelve a iniciar sesión para continuar." });
        onPasswordChanged();
      } else {
        setFeedback({ kind: "success", message: "Datos de cuenta actualizados." });
        emailField.current?.focus();
      }
    } catch (error) {
      if (error instanceof Error && error.message !== "Failed to fetch") {
        setFeedback({ kind: "error", message: error.message });
      } else {
        setFeedback({ kind: "error", message: "No se pudo conectar. Inténtalo de nuevo." });
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <DiaryDialog
      titleId="account-settings-title"
      descriptionId="account-settings-description"
      submitting={saving}
      getFallbackFocus={getFallbackFocus}
      onClose={onClose}
    >
      <div className="account-settings">
        <div className="dialog-header">
          <div>
            <p className="account-settings-kicker">Tu cuenta</p>
            <h2 id="account-settings-title" className="app-title">Ajustes de cuenta</h2>
          </div>
          <button type="button" className="app-button dialog-icon" aria-label="Cerrar ajustes" onClick={onClose} disabled={saving}>
            <XMarkIcon aria-hidden="true" className="h-5 w-5" />
          </button>
        </div>
        <p id="account-settings-description" className="app-muted">Gestiona tus datos personales y el acceso a WhatMeal.</p>

        {feedback && <p role={feedback.kind === "error" ? "alert" : "status"} className={`app-feedback mt-4 ${feedback.kind === "error" ? "app-error" : ""}`}>{feedback.message}</p>}

        {loading ? <p role="status" className="app-feedback mt-4">Cargando tus datos…</p> : (
          <>
            <form className="app-form account-settings-form" onSubmit={save}>
              <div className="account-settings-section">
                <h3>Datos personales</h3>
                <label>
                  Nombre
                  <input className="app-field" value={form.name} onChange={event => setForm(current => ({ ...current, name: event.target.value }))} autoComplete="name" />
                </label>
                <label>
                  Correo electrónico
                  <input ref={emailField} className="app-field" type="email" value={form.email} onChange={event => setForm(current => ({ ...current, email: event.target.value }))} autoComplete="email" required />
                </label>
              </div>

              <div className="account-settings-section">
                <h3>Cambiar contraseña</h3>
                <p className="app-muted text-sm">Déjalo en blanco si no quieres cambiarla.</p>
                <label>
                  Nueva contraseña
                  <input className="app-field" type="password" value={password} onChange={event => setPassword(event.target.value)} autoComplete="new-password" minLength={PASSWORD_MIN_LENGTH} />
                </label>
                <label>
                  Repite la contraseña
                  <input className="app-field" type="password" value={passwordConfirmation} onChange={event => setPasswordConfirmation(event.target.value)} autoComplete="new-password" minLength={PASSWORD_MIN_LENGTH} />
                </label>
              </div>

              <button type="submit" className="app-button app-button-primary" disabled={saving}>
                {saving ? "Guardando…" : "Guardar cambios"}
              </button>
            </form>

            <section className="account-danger-zone" aria-labelledby="account-danger-title">
              <h3 id="account-danger-title">Zona de peligro</h3>
              <p>Eliminar tu cuenta es permanente. Tus comidas se conservarán con su identificador original, pero perderás el acceso.</p>
              <button type="button" className="app-button app-button-danger" onClick={onRequestDelete} disabled={saving}>Eliminar mi cuenta</button>
            </section>
          </>
        )}
      </div>
    </DiaryDialog>
  );
}
