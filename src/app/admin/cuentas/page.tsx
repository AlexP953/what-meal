import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { isAdmin, requireSession } from "@/lib/authz";
import AccessScreen from "../../components/AccessScreen";
import AccountSearch from "./AccountSearch";

export const metadata: Metadata = { title: "Consultar cuentas | WhatMeal" };

export default async function AdminAccountsPage() {
  const { session, error } = await requireSession();
  if (error?.status === 401) redirect("/login");

  if (!session) {
    return (
      <AccessScreen title="Consultar cuentas" description="El servicio no está disponible en este momento.">
        <p role="alert" className="app-feedback app-error mt-4">No pudimos verificar tu sesión.</p>
        <form action="/admin/cuentas" className="mt-4">
          <button type="submit" className="app-button app-button-primary">Volver a comprobar la sesión</button>
        </form>
      </AccessScreen>
    );
  }

  if (!isAdmin(session)) {
    return (
      <AccessScreen title="Permisos insuficientes" description="Esta página requiere una cuenta de administrador.">
        <Link href="/meals" className="app-link mt-4" prefetch={false}>Volver al diario</Link>
      </AccessScreen>
    );
  }

  return <AccountSearch key={session.expires} expiresAt={Date.parse(session.expires)} />;
}
