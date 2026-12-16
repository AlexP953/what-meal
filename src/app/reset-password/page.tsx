"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import AccessScreen from "../components/AccessScreen";
import { readResetFragment, submitResetConfirmation } from "./submit";
import { PASSWORD_MIN_LENGTH, PASSWORD_MAX_BYTES } from "@/shared/password";

type Outcome = "changed" | "invalid";
type View = { kind: "loading" } | { kind: "ready"; token: string } | { kind: Outcome };

function ResetForm({ token, onOutcome }: { token: string; onOutcome: (outcome: Outcome) => void }) {
  const submitting = useRef(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<Extract<Awaited<ReturnType<typeof submitResetConfirmation>>, { kind: "error" }>>();

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const password = String(new FormData(event.currentTarget).get("password") ?? "");
    submitting.current = true;
    setLoading(true);
    setError(undefined);

    const result = await submitResetConfirmation(token, password);
    if (result.kind !== "error") {
      onOutcome(result.kind);
    } else {
      setError(result);
      submitting.current = false;
      setLoading(false);
    }
  }

  return (
    <>
      <form method="post" onSubmit={handleSubmit} className="app-form" aria-busy={loading}>
        <div>
          <label htmlFor="password">Contraseña nueva</label>
          <input id="password" name="password" type="password" autoComplete="new-password" minLength={PASSWORD_MIN_LENGTH}
            required readOnly={loading} className="app-field" aria-invalid={Boolean(error?.password)}
            aria-describedby={error?.password ? "reset-password-help reset-password-error" : "reset-password-help"} />
          <p id="reset-password-help" className="app-muted mt-2 text-sm">Usa al menos {PASSWORD_MIN_LENGTH} caracteres y un máximo de {PASSWORD_MAX_BYTES} bytes UTF-8.</p>
        </div>
        <button type="submit" disabled={loading} className="app-button app-button-primary">
          {loading ? "Guardando contraseña…" : "Guardar contraseña"}
        </button>
      </form>
      <p role="status" className="sr-only">{loading ? "Guardando contraseña…" : ""}</p>
      {error && <p id="reset-password-error" role="alert" className="app-feedback app-error mt-3">{error.message}</p>}
    </>
  );
}

export default function ResetPasswordPage() {
  const [view, setView] = useState<View>({ kind: "loading" });
  const notice = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    function openFragment() {
      const token = readResetFragment(window.location, window.history);
      setView(token ? { kind: "ready", token } : { kind: "invalid" });
    }
    const frame = window.requestAnimationFrame(openFragment);
    function updateFragment() {
      window.cancelAnimationFrame(frame);
      openFragment();
    }
    window.addEventListener("hashchange", updateFragment);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", updateFragment);
    };
  }, []);

  useEffect(() => {
    if (view.kind === "changed" || view.kind === "invalid") notice.current?.focus();
  }, [view.kind]);

  return (
    <AccessScreen title="Cambiar contraseña" description="Establece una contraseña nueva para tu cuenta.">
      {view.kind === "loading" && <p role="status" className="app-muted mt-4">Cargando enlace…</p>}
      {view.kind === "ready" && (
        <ResetForm key={view.token} token={view.token} onOutcome={kind => {
          setView(current => current.kind === "ready" && current.token === view.token ? { kind } : current);
        }} />
      )}
      {view.kind === "invalid" && (
        <>
          <p ref={notice} tabIndex={-1} role="alert" className="app-feedback app-error mt-4">
            El enlace no es válido o ha caducado.
          </p>
          <p className="mt-3 text-sm"><Link href="/forgot-password" className="app-link">Solicitar otro enlace</Link></p>
        </>
      )}
      {view.kind === "changed" && (
        <p ref={notice} tabIndex={-1} role="status" className="app-feedback mt-4">Contraseña actualizada.</p>
      )}
      <p className="mt-3 text-sm"><Link href="/login" className="app-link">Volver a iniciar sesión</Link></p>
    </AccessScreen>
  );
}
