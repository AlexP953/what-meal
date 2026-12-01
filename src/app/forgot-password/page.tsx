"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import AccessScreen from "../components/AccessScreen";
import { useHydrated } from "../use-hydrated";
import { submitResetRequest } from "./submit";

const errors = {
  invalid: "Introduce un correo electrónico válido.",
  limited: "Demasiadas solicitudes. Espera antes de volver a intentarlo.",
  unavailable: "No se pudo enviar la solicitud. Inténtalo más tarde.",
  connection: "No se pudo conectar. Comprueba tu conexión e inténtalo de nuevo.",
};

export default function ForgotPasswordPage() {
  const hydrated = useHydrated();
  const submitting = useRef(false);
  const confirmation = useRef<HTMLParagraphElement>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<Awaited<ReturnType<typeof submitResetRequest>>>();
  const accepted = result === "accepted";
  const error = result && result !== "accepted" ? errors[result] : undefined;

  useEffect(() => {
    if (accepted) confirmation.current?.focus();
  }, [accepted]);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const email = String(new FormData(event.currentTarget).get("email") ?? "");
    submitting.current = true;
    setLoading(true);
    setResult(undefined);
    setResult(await submitResetRequest(email));
    submitting.current = false;
    setLoading(false);
  }

  return (
    <AccessScreen title="Recuperar contraseña" description="Introduce el correo de tu cuenta para solicitar un enlace.">
      {!accepted && (
        <form method="post" onSubmit={handleSubmit} className="app-form" aria-busy={loading}>
          <label htmlFor="email">
            Correo electrónico
            <input id="email" name="email" type="email" autoComplete="email" maxLength={254} required
              readOnly={loading} className="app-field" aria-invalid={result === "invalid"}
              aria-describedby={result === "invalid" ? "reset-request-error" : undefined} />
          </label>
          <button type="submit" disabled={!hydrated || loading} className="app-button app-button-primary">
            {loading ? "Enviando solicitud…" : "Enviar enlace"}
          </button>
        </form>
      )}
      <p ref={confirmation} tabIndex={-1} role="status" className={accepted ? "app-feedback mt-4" : "sr-only"}>
        {accepted ? "Si existe una cuenta con ese correo, recibirás un enlace para cambiar tu contraseña." : loading ? "Enviando solicitud…" : ""}
      </p>
      {error && <p id="reset-request-error" role="alert" className="app-feedback app-error mt-3">{error}</p>}
      <p className="mt-3 text-sm"><Link href="/login" className="app-link">Volver a iniciar sesión</Link></p>
    </AccessScreen>
  );
}
