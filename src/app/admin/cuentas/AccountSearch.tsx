"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ACCOUNT_SEARCH_MAX_LENGTH, type AccountSearchResult } from "@/shared/account-search";
import { holdDiaryLock, watchSessionChange } from "../../session-client";
import { useHydrated } from "../../use-hydrated";

type AccessEnd = "changed" | "denied" | "expired";

type View =
  | { status: "idle" | "loading" | AccessEnd }
  | { status: "error"; page: number }
  | { status: "done"; page: number; result: AccountSearchResult };

const dateFormat = new Intl.DateTimeFormat("es-ES", { dateStyle: "medium", timeZone: "UTC" });

export default function AccountSearch({ expiresAt }: { expiresAt: number }) {
  const [term, setTerm] = useState("");
  const [view, setView] = useState<View>({ status: "idle" });
  const active = useRef<AbortController | null>(null);
  const statusText = useRef<HTMLParagraphElement>(null);
  const hydrated = useHydrated();
  const unsupported = hydrated && !navigator.locks;

  useEffect(() => {
    function clear(reason?: AccessEnd) {
      active.current?.abort();
      flushSync(() => {
        setTerm("");
        setView(previous => {
          if (reason) return { status: reason };
          if (previous.status === "changed" || previous.status === "denied" || previous.status === "expired") return previous;
          return { status: "idle" };
        });
      });
    }

    function hide() {
      if (document.visibilityState === "hidden") clear();
    }

    const leave = () => clear();
    const unwatch = watchSessionChange(() => clear("changed"));
    const expiry = setTimeout(() => clear("expired"), Math.max(0, expiresAt - Date.now()));
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", leave);

    return () => {
      active.current?.abort();
      clearTimeout(expiry);
      unwatch();
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("pagehide", leave);
    };
  }, [expiresAt]);

  async function search(page: number) {
    active.current?.abort();
    if (expiresAt <= Date.now()) {
      setTerm("");
      setView({ status: "expired" });
      return;
    }
    const query = term.trim();
    if (!query) {
      setTerm("");
      setView({ status: "idle" });
      return;
    }

    const controller = new AbortController();
    active.current = controller;
    setView({ status: "loading" });

    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
      // Coordinate with login and logout in other tabs while the search uses the session cookie.
      await holdDiaryLock(signal, async () => {
        signal.throwIfAborted();
        const response = await fetch("/api/admin/accounts/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ query, page }),
          cache: "no-store",
          signal,
        });
        signal.throwIfAborted();
        if (response.status === 401 || response.status === 403) {
          setTerm("");
          setView({ status: response.status === 401 ? "expired" : "denied" });
          return;
        }
        if (!response.ok) throw new Error("Account search failed");
        const result: AccountSearchResult = await response.json();
        signal.throwIfAborted();
        if (expiresAt <= Date.now()) {
          setTerm("");
          setView({ status: "expired" });
          return;
        }
        setView({ status: "done", page, result });
      });
    } catch {
      if (!controller.signal.aborted) setView({ status: "error", page });
    } finally {
      if (active.current === controller) active.current = null;
    }
  }

  function changePage(page: number) {
    statusText.current?.focus();
    void search(page);
  }

  const locked = unsupported || view.status === "changed" || view.status === "denied" || view.status === "expired";
  let message = "Introduce un nombre o correo para buscar una cuenta.";
  if (view.status === "loading") message = "Buscando cuentas…";
  if (view.status === "changed") message = "Tu sesión cambió. Vuelve a comprobarla para consultar cuentas.";
  if (view.status === "expired") message = "Tu sesión ha terminado.";
  if (view.status === "denied") message = "Permisos insuficientes para consultar cuentas.";
  if (unsupported) message = "Abre WhatMeal en un navegador compatible y mediante una conexión segura para consultar cuentas.";
  if (view.status === "error") message = "La búsqueda no está disponible en este momento.";
  if (view.status === "done") {
    const count = view.result.accounts.length;
    message = count === 0 ? "No se encontraron cuentas." : `Página ${view.page} · ${count} ${count === 1 ? "cuenta" : "cuentas"}`;
  }

  return (
    <main className="app-surface">
      <div className="diary-shell">
        <header className="diary-header">
          <span className="diary-brand">What<span>Meal</span></span>
          <Link href="/meals" className="app-link" prefetch={false}>Volver al diario</Link>
        </header>
        <section className="diary-intro" aria-labelledby="accounts-title">
          <h1 id="accounts-title" className="app-title">Consultar cuentas</h1>
        </section>
        {!locked && (
          <form method="post" autoComplete="off" className="app-form sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end" onSubmit={event => {
            event.preventDefault();
            void search(1);
          }}>
            <label htmlFor="account-query">Nombre o correo
              <input id="account-query" className="app-field" type="search" maxLength={ACCOUNT_SEARCH_MAX_LENGTH}
                spellCheck={false} value={term} onChange={event => {
                  active.current?.abort();
                  setTerm(event.target.value);
                  setView({ status: "idle" });
                }} />
            </label>
            <button type="submit" className="app-button app-button-primary" disabled={!hydrated}>Buscar</button>
          </form>
        )}
        <p ref={statusText} tabIndex={-1} role="status" className={`app-feedback mt-4 ${locked || view.status === "error" ? "app-error" : ""}`}>
          {message}
        </p>
        {view.status === "changed" && (
          <form action="/admin/cuentas" className="mt-3">
            <button type="submit" className="app-button">Volver a comprobar la sesión</button>
          </form>
        )}
        {view.status === "expired" && <Link href="/login" className="app-link">Iniciar sesión</Link>}
        {view.status === "error" && (
          <button type="button" className="app-button mt-3" onClick={() => changePage(view.page)}>Reintentar</button>
        )}
        {view.status === "done" && (
          <>
            {view.result.accounts.length > 0 && (
              <ul className="mt-3 grid gap-2" aria-label="Cuentas encontradas">
                {view.result.accounts.map(account => (
                  <li key={account.email} className="rounded-xl border border-[#cbd7c7] bg-[#fffefa] p-4 wrap-anywhere">
                    <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto_auto]">
                      <div><dt className="app-muted text-sm">Nombre</dt><dd>{account.name?.trim() || "Sin nombre"}</dd></div>
                      <div><dt className="app-muted text-sm">Correo</dt><dd>{account.email}</dd></div>
                      <div><dt className="app-muted text-sm">Rol</dt><dd>{account.role === "admin" ? "Administrador" : "Usuario"}</dd></div>
                      <div><dt className="app-muted text-sm">Fecha de alta</dt><dd><time dateTime={account.createdAt}>{dateFormat.format(new Date(account.createdAt))}</time></dd></div>
                    </dl>
                  </li>
                ))}
              </ul>
            )}
            {(view.page > 1 || view.result.hasNext) && (
              <nav aria-label="Páginas de resultados" className="mt-4 flex flex-wrap gap-2">
                <button type="button" className="app-button" disabled={view.page === 1} onClick={() => changePage(view.page - 1)}>Anterior</button>
                <button type="button" className="app-button" disabled={!view.result.hasNext} onClick={() => changePage(view.page + 1)}>Siguiente</button>
              </nav>
            )}
          </>
        )}
      </div>
    </main>
  );
}
