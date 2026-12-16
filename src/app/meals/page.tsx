"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type Ref, type RefObject } from "react";
import Link from "next/link";
import { flushSync } from "react-dom";
import MealFormDialog from "./MealFormDialog";
import DiaryFiltersDialog from "./DiaryFiltersDialog";
import DiaryDialog from "./DiaryDialog";
import AccountSettingsDialog from "./AccountSettingsDialog";
import MealRemindersDialog from "./MealRemindersDialog";
import { pauseReminders, resumeReminders, type ReminderSettings } from "./local-reminders";
import { requestAccountDeletion, type DeletionError, type DeletionResult } from "./account-deletion-client";
import { reactionLabels, typeLabels } from "./labels";
import {
  applyDiaryChange, defaultDiaryFilters, formatMealDate, hasDiaryFilters, readDiary, watchDiaryExpiry,
  type DiaryChange, type DiaryFilters, type DiaryMeal, type DiarySnapshot,
} from "./diary-client";
import { FunnelIcon, Bars3Icon, PlusIcon, ChevronRightIcon, Cog6ToothIcon, ShieldCheckIcon, ArrowRightOnRectangleIcon, BellIcon } from "@heroicons/react/24/outline";
import type { DiaryDraft, MealDraft } from "./diary-draft";
import { holdDiaryLock, postAuth, readSession, sameSession, watchSessionChange, type SessionCheck, type VerifiedSession } from "../session-client";
import SessionUnavailable from "./SessionUnavailable";
import AccessScreen from "../components/AccessScreen";
import { notificationsEnabled } from "@/shared/config";
import EnableNotifications from "../components/EnableNotifications";

type DiaryConfirmation = { id: number; message: string };
type DiaryResume = {
  diary?: DiarySnapshot;
  requestedFilters: DiaryFilters;
  confirmation?: DiaryConfirmation;
  reviewingMutation: boolean;
  draft?: DiaryDraft;
};
type SessionDiary = { session: VerifiedSession; resume: DiaryResume };
type DeletionFailure = { error: DeletionError; recheckRequested?: boolean };

const deletionErrors: Record<DeletionError, string> = {
  rejected: "No se pudo eliminar tu cuenta.",
  uncertain: "No se pudo confirmar la baja.",
};

function focusRecoveryNotice(notice: HTMLParagraphElement | null) {
  notice?.focus();
}

export default function MealsPage() {
  const [{ session, resume, deletionConfirmed }, setView] = useState<{
    session?: SessionCheck; resume?: DiaryResume; deletionConfirmed?: boolean;
  }>({});
  const committedView = useRef<(() => SessionDiary) | null>(null);
  const saved = useRef<SessionDiary>(undefined);
  const seenAuthAttempts = useRef(new Set<string>());
  const [attempt, setAttempt] = useState(0);
  const diaryLifetime = useRef<AbortController>(undefined);
  const pendingDeletion = useRef<{ lifetime: AbortSignal; result: Promise<DeletionResult> }>(undefined);
  const deletedAccount = useRef<string>(undefined);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deletionFailure, setDeletionFailure] = useState<DeletionFailure & { session: VerifiedSession }>();

  useEffect(() => {
    if (session?.status === "absent") void pauseReminders().catch(() => {});
  }, [session?.status]);

  const finishAccountDeletion = useCallback((lifetime: AbortController, discardDiary?: () => void) => {
    deletedAccount.current = undefined;
    saved.current = undefined;
    lifetime.abort();
    flushSync(() => {
      discardDiary?.();
      setView({ session: { status: "absent" } });
    });
    window.location.replace("/login");
  }, []);

  useEffect(() => {
    const lifetime = new AbortController();
    const { signal } = lifetime;
    const released = new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true }));
    diaryLifetime.current = lifetime;
    let holdingLock = false;
    let checking = false;
    let suspended = false;

    async function verify() {
      const deletion = pendingDeletion.current;
      if (!holdingLock || checking || signal.aborted || deletion?.lifetime === signal) return;
      checking = true;
      // A resumed diary must verify the session after the request outcome is known.
      if (deletion) await deletion.result;
      if (signal.aborted) return;
      const result = await readSession(signal);
      checking = false;
      if (signal.aborted || pendingDeletion.current?.lifetime === signal) return;
      if (deletedAccount.current && (result.status === "absent" ||
          (result.status === "verified" && result.userId === deletedAccount.current))) {
        finishAccountDeletion(lifetime);
        return;
      }
      if (result.status === "verified") deletedAccount.current = undefined;
      if (result.status === "unavailable") {
        saved.current = committedView.current?.() ?? saved.current;
        flushSync(() => setView({ session: result, deletionConfirmed: Boolean(deletedAccount.current) }));
        return;
      }

      const previous = saved.current;
      if (result.status === "verified" && previous) {
        if (sameSession(previous.session, result)) {
          flushSync(() => setView({ session: result, resume: previous.resume }));
        } else {
          setView({ session: { status: "absent" } });
          lifetime.abort();
        }
      } else {
        setView({ session: result });
      }
      saved.current = undefined;
    }

    function hide() {
      saved.current = committedView.current?.() ?? saved.current;
      flushSync(() => setView({}));
      lifetime.abort();
    }

    function invalidate(authAttempt: string) {
      if (seenAuthAttempts.current.has(authAttempt) || (signal.aborted && !suspended)) return;
      seenAuthAttempts.current.add(authAttempt);
      if (suspended) return;
      hide();
      setAttempt(value => value + 1);
    }

    function suspend() {
      if (signal.aborted) return;
      suspended = true;
      hide();
    }

    function verifyVisible() {
      if (document.visibilityState !== "visible") return;
      if (suspended) {
        suspended = false;
        setAttempt(value => value + 1);
      } else {
        void verify();
      }
    }

    const stopWatching = watchSessionChange(invalidate);
    window.addEventListener("pagehide", suspend);
    window.addEventListener("pageshow", verifyVisible);
    document.addEventListener("freeze", suspend);
    document.addEventListener("resume", verifyVisible);
    document.addEventListener("visibilitychange", verifyVisible);
    window.addEventListener("focus", verifyVisible);

    void holdDiaryLock(signal, async () => {
      if (signal.aborted) return;
      holdingLock = true;
      await verify();
      await released;
    }).catch(() => {
      if (!signal.aborted) setView({ session: { status: navigator.locks ? "unavailable" : "unsupported" } });
    });

    return () => {
      lifetime.abort();
      stopWatching();
      window.removeEventListener("pagehide", suspend);
      window.removeEventListener("pageshow", verifyVisible);
      document.removeEventListener("freeze", suspend);
      document.removeEventListener("resume", verifyVisible);
      document.removeEventListener("visibilitychange", verifyVisible);
      window.removeEventListener("focus", verifyVisible);
    };
  }, [attempt, finishAccountDeletion]);

  async function deleteAccount(session: VerifiedSession, discardDiary: () => void) {
    const lifetime = diaryLifetime.current;
    if (!lifetime || lifetime.signal.aborted || pendingDeletion.current) return;

    const result = requestAccountDeletion(session.userId);
    pendingDeletion.current = { lifetime: lifetime.signal, result };
    setDeletionFailure(undefined);
    setDeletingAccount(true);

    const outcome = await result;
    pendingDeletion.current = undefined;
    setDeletingAccount(false);
    if (outcome === "confirmed") {
      deletedAccount.current = session.userId;
      await pauseReminders(session.userId, true).catch(() => {});
      if (saved.current?.session.userId === session.userId) saved.current = undefined;
      if (!lifetime.signal.aborted) finishAccountDeletion(lifetime, discardDiary);
      return;
    }

    setDeletionFailure({ session, error: outcome === "session-lost" ? "rejected" : outcome });
    if (outcome === "session-lost") {
      if (saved.current && sameSession(saved.current.session, session)) saved.current = undefined;
      if (!lifetime.signal.aborted) {
        lifetime.abort();
        discardDiary();
        setView({ session: { status: "absent" } });
      }
    }
  }

  function recheckSession() {
    saved.current = committedView.current?.() ?? saved.current;
    diaryLifetime.current?.abort();
    setDeletionFailure(current => current && { ...current, recheckRequested: true });
    setView({});
    setAttempt(value => value + 1);
  }

  const noticeRef = deletionFailure?.recheckRequested ? focusRecoveryNotice : undefined;
  if (!session) return (
    <main className="app-surface session-loading-screen">
      <div className="session-loading-content">
        <span className="session-loading-spinner" aria-hidden="true" />
        <div className="diary-brand" aria-hidden="true">What<span>Meal</span></div>
        <p className="sr-only" role="status" ref={noticeRef} tabIndex={noticeRef ? -1 : undefined}>Comprobando sesión…</p>
        {deletionFailure && <p className="app-feedback app-error mt-4">{deletionErrors[deletionFailure.error]}</p>}
      </div>
    </main>
  );
  if (session.status === "unsupported") return (
    <AccessScreen title="Diario de comidas" description="Abre el diario con un navegador compatible con Web Locks.">
      <p role="alert" className="app-feedback app-error mt-4">Usa Chrome en HTTPS o en localhost para proteger los cambios de sesión entre pestañas.</p>
    </AccessScreen>
  );
  if (session.status === "unavailable") return <SessionUnavailable
    notice={deletionConfirmed ? "La baja se completó." : deletionFailure && deletionErrors[deletionFailure.error]}
    noticeRef={noticeRef}
    retry={recheckSession}
  />;
  if (session.status !== "verified") return <SessionLost deletionError={deletionFailure?.error} noticeRef={noticeRef} />;
  return <AccountMeals
    key={`${session.userId}:${session.expiresAt}`}
    session={session}
    resume={resume}
    captureRef={committedView}
    onSignOut={() => diaryLifetime.current?.abort()}
    onDeleteAccount={deleteAccount}
    onCheckSession={recheckSession}
    deletingAccount={deletingAccount}
    deletionFailure={deletionFailure && sameSession(deletionFailure.session, session) ? deletionFailure : undefined}
    clearDeletionError={() => setDeletionFailure(undefined)}
  />;
}

function SessionLost({ deletionError, noticeRef }: { deletionError?: DeletionError; noticeRef?: Ref<HTMLParagraphElement> }) {
  return (
    <AccessScreen title="Diario de comidas" description="Vuelve a iniciar sesión para ver tus comidas.">
      <p role="alert" ref={noticeRef} tabIndex={noticeRef ? -1 : undefined} className="app-feedback app-error mt-4">
        {deletionError && `${deletionErrors[deletionError]} `}La sesión ya no está disponible.
      </p>
      <div className="mt-3 flex flex-wrap gap-x-4">
        <Link href="/login" className="app-link">Iniciar sesión</Link>
        <form action="/meals">
          <button type="submit" className="app-link">Volver a comprobar la sesión</button>
        </form>
      </div>
    </AccessScreen>
  );
}

function AccountMeals({ session, resume, captureRef, onSignOut, onDeleteAccount, onCheckSession, deletingAccount, deletionFailure, clearDeletionError }: {
  session: VerifiedSession;
  resume?: DiaryResume;
  captureRef: RefObject<(() => SessionDiary) | null>;
  onSignOut: () => void;
  onDeleteAccount: (session: VerifiedSession, discardDiary: () => void) => Promise<void>;
  onCheckSession: () => void;
  deletingAccount: boolean;
  deletionFailure?: DeletionFailure;
  clearDeletionError: () => void;
}) {
  const { userId, expiresAt } = session;
  const captureDialog = useRef<(() => DiaryDraft) | null>(null);
  const [diary, setDiary] = useState<DiarySnapshot | null | undefined>(resume?.diary);
  const [loading, setLoading] = useState(true);
  const [reviewingMutation, setReviewingMutation] = useState(resume?.reviewingMutation ?? false);
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState(resume?.confirmation);
  const confirmationId = useRef(resume?.confirmation?.id ?? 0);
  const signOutPending = useRef(false);
  const [logout, setLogout] = useState<"pending" | "error">();
  const sessionExpired = diary === null;
  const [request, setRequest] = useState({ filters: resume?.requestedFilters ?? defaultDiaryFilters });
  const pendingRequest = useRef<AbortController>(null);
  const filterButton = useRef<HTMLButtonElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const getFallbackFocus = useCallback(() => title.current, []);

  const initialDraft = resume?.draft;
  const [mealForm, setMealForm] = useState<{ meal?: DiaryMeal; restored?: MealDraft } | undefined>(
    initialDraft?.kind === "meal" ? { meal: initialDraft.meal, restored: initialDraft } : undefined,
  );
  const [filterDraft, setFilterDraft] = useState(initialDraft?.kind === "filters" ? initialDraft.filters : undefined);

  useLayoutEffect(() => {
    if (diary === null) return;
    captureRef.current = () => ({
      session,
      resume: {
        diary,
        requestedFilters: request.filters,
        confirmation,
        reviewingMutation,
        draft: captureDialog.current?.(),
      },
    });
    return () => { captureRef.current = null; };
  }, [captureRef, session, diary, request.filters, confirmation, reviewingMutation]);

  const [menuOpen, setMenuOpen] = useState(false);
  const [accountSettingsOpen, setAccountSettingsOpen] = useState(false);
  const [remindersOpen, setRemindersOpen] = useState<{ initialDraft?: ReminderSettings } | undefined>(
    initialDraft?.kind === "reminders" ? { initialDraft: initialDraft.settings } : undefined,
  );
  const [reminderError, setReminderError] = useState("");
  const [accountConfirmation, setAccountConfirmation] = useState(false);
  const deletionError = deletionFailure?.error;
  const showAccountConfirmation = accountConfirmation || Boolean(deletionFailure && !deletionFailure.recheckRequested);
  const deletionErrorAction = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (showAccountConfirmation && deletionError) deletionErrorAction.current?.focus();
  }, [showAccountConfirmation, deletionError]);

  function closeAccountConfirmation() {
    clearDeletionError();
    setAccountConfirmation(false);
  }
  function openAccountSettings() {
    setMenuOpen(false);
    setAccountSettingsOpen(true);
  }
  const menuRef = useRef<HTMLDivElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }

    if (!menuOpen) return;
    document.addEventListener("click", handleClickOutside);
    return () => document.removeEventListener("click", handleClickOutside);
  }, [menuOpen]);

  const expireSession = useCallback(() => {
    captureRef.current = null;
    pendingRequest.current?.abort();
    setDiary(null);
    setMealForm(undefined);
    setFilterDraft(undefined);
    setRemindersOpen(undefined);
    setAccountConfirmation(false);
  }, [captureRef]);

  async function closeSession() {
    if (signOutPending.current) return;
    signOutPending.current = true;
    flushSync(() => {
      expireSession();
      setLogout("pending");
    });
    onSignOut();
    try {
      await pauseReminders(userId).catch(() => {});
      const response = await postAuth("signout", new URLSearchParams({ callbackUrl: "/login" }), async (reply, signal) => {
        if (!reply.ok) throw new Error("Sign-out failed");
        const { url } = await reply.json();
        if (typeof url !== "string" || new URL(url).pathname !== "/login") throw new Error("Sign-out failed");
        if ((await readSession(signal)).status !== "absent") throw new Error("Sign-out failed");
      });
      if (!response) throw new Error("Sign-out failed");
      window.location.replace("/login");
    } catch {
      setLogout("error");
      signOutPending.current = false;
    }
  }

  useEffect(() => {
    if (!sessionExpired) return watchDiaryExpiry(expiresAt, expireSession);
  }, [expiresAt, expireSession, sessionExpired]);

  useEffect(() => {
    if (sessionExpired) {
      if (!signOutPending.current) void pauseReminders(userId).catch(() => {});
      return;
    }
    let active = true;
    void resumeReminders(userId).catch(() => {
      if (active) setReminderError("No se pudieron recuperar los recordatorios. Revisa sus ajustes.");
    });
    return () => { active = false; };
  }, [userId, sessionExpired]);

  useEffect(() => {
    if (sessionExpired || !(expiresAt > Date.now())) return;
    const controller = new AbortController();
    const { signal } = controller;
    pendingRequest.current = controller;

    async function load() {
      try {
        const result = await readDiary(request.filters, userId, signal);
        if (signal.aborted) return;
        if (result === null || !(expiresAt > Date.now())) {
          expireSession();
          return;
        }
        setDiary(current => current !== null && !signal.aborted ? result : current);
        setError("");
        setReviewingMutation(false);
      } catch {
        if (signal.aborted) return;
        if (!(expiresAt > Date.now())) {
          expireSession();
          return;
        }
        setError("No se pudieron consultar las comidas.");
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }

    void load();
    return () => controller.abort();
  }, [request, sessionExpired, userId, expiresAt, expireSession]);

  function refresh(filters?: DiaryFilters) {
    pendingRequest.current?.abort();
    setError("");
    setLoading(true);
    setRequest(current => ({ filters: filters ?? current.filters }));
  }

  function checkMutation() {
    setMealForm(undefined);
    setReviewingMutation(true);
    refresh(defaultDiaryFilters);
  }

  function confirmChange(change: DiaryChange, message: string) {
    if (!(expiresAt > Date.now())) {
      expireSession();
      return;
    }
    setDiary(current => current && {
      ...current, meals: applyDiaryChange(current.meals, current.filters, change),
    });
    setConfirmation({ id: ++confirmationId.current, message });
    refresh();
  }

  if (logout) {
    return (
      <AccessScreen title="Cerrar sesión" description="Tu diario permanece oculto mientras cierras la sesión.">
        {logout === "pending" ? <p role="status" className="app-feedback mt-4">Cerrando sesión…</p> : (
          <>
            <p role="alert" className="app-feedback app-error mt-4">No se pudo cerrar la sesión. Comprueba tu conexión.</p>
            <button type="button" className="app-button mt-4" onClick={() => void closeSession()}>Reintentar cierre</button>
          </>
        )}
      </AccessScreen>
    );
  }

  if (sessionExpired) return <SessionLost deletionError={deletionError} />;

  const filters = diary?.filters ?? defaultDiaryFilters;
  const filtered = hasDiaryFilters(filters);
  const filterSummary = [
    filters.type && typeLabels[filters.type],
    filters.reactions.map(reaction => reactionLabels[reaction]).join(" / "),
    filters.dateFrom && `Desde ${formatMealDate(filters.dateFrom)}`,
    filters.dateTo && `Hasta ${formatMealDate(filters.dateTo)}`,
  ].filter(Boolean).join(" · ");
  const empty = diary?.meals.length === 0 && !filtered;

  return (
    <main className="app-surface">
      <div className="diary-shell">
        <header className="diary-header">
          <span className="diary-brand">What<span>Meal</span></span>
          <div ref={menuRef} className="relative" onKeyDown={event => {
            if (event.key === "Escape" && menuOpen) {
              setMenuOpen(false);
              menuButton.current?.focus();
            }
          }}>
            <button
              ref={menuButton}
              type="button"
              onClick={() => setMenuOpen(open => !open)}
              className="app-button dialog-icon"
              aria-label="Menú de cuenta"
              aria-expanded={menuOpen}
              aria-controls={menuOpen ? "diary-account-actions" : undefined}
            >
              <Bars3Icon aria-hidden="true" className="h-5 w-5" />
            </button>
            {menuOpen && (
              <div id="diary-account-actions" className="diary-account-actions">
                <p className="account-menu-label">Cuenta</p>
                <button type="button" className="account-menu-item" onClick={openAccountSettings}>
                  <Cog6ToothIcon aria-hidden="true" className="h-5 w-5" />
                  Ajustes de cuenta
                </button>
                <button type="button" className="account-menu-item" onClick={() => {
                  setMenuOpen(false);setRemindersOpen({});setReminderError("");
                }}>
                  <BellIcon aria-hidden="true" className="h-5 w-5" />
                  Recordatorios
                </button>
                {session.role === "admin" && (
                  <Link href="/admin/cuentas" prefetch={false} className="account-menu-item">
                    <ShieldCheckIcon aria-hidden="true" className="h-5 w-5" />
                    Consultar cuentas
                  </Link>
                )}
                {notificationsEnabled && <div className="account-menu-item account-menu-notifications"><EnableNotifications userId={userId} onDone={() => {
                  menuButton.current?.focus();
                }} /></div>}
                <div className="account-menu-divider" />
                <button type="button" onClick={() => void closeSession()} className="account-menu-item">
                  <ArrowRightOnRectangleIcon aria-hidden="true" className="h-5 w-5" />
                  Cerrar sesión
                </button>
              </div>
            )}
          </div>
        </header>

        <section className="diary-intro" aria-labelledby="diary-title">
          <div className="min-w-0">
            <h1 ref={title} id="diary-title" tabIndex={-1} className="app-title">Tus comidas</h1>
            <p className="app-muted">
              {empty ? "Empieza por añadir tu primera comida y anota cómo te sentó." : "Consulta y registra tus comidas."}
            </p>
          </div>
          {diary && (
            <button className="app-button app-button-primary shrink-0" aria-disabled={reviewingMutation} onClick={event => {
              if (reviewingMutation) return;
              event.currentTarget.focus();
              setMealForm({});
            }}>
              <PlusIcon aria-hidden="true" className="h-5 w-5" />
              Añadir comida
            </button>
          )}
        </section>

        <p role="status" className={loading ? "app-feedback mt-4" : "sr-only"}>
          {loading ? diary ? "Actualizando comidas…" : "Cargando comidas…" : ""}
        </p>
        {error && (
          <div className="app-feedback app-error mt-4 flex flex-wrap items-center justify-between gap-x-4">
            <p role="alert">{reviewingMutation
              ? "No se pudieron consultar las comidas. Reintenta antes de hacer cambios."
              : error}</p>
            <button type="button" onClick={() => {
              title.current?.focus();
              refresh();
            }} className="app-link">Reintentar consulta</button>
          </div>
        )}

        <div role="status">
          {confirmation && <p key={confirmation.id} className="app-feedback mt-4">{confirmation.message}</p>}
        </div>
        {reminderError && <p role="alert" className="app-feedback app-error mt-4">{reminderError} <button type="button" className="app-link" onClick={() => setRemindersOpen({})}>Revisar recordatorios</button></p>}
        {!showAccountConfirmation && deletionError && (
          <p role="alert" ref={focusRecoveryNotice} tabIndex={-1} className="app-feedback app-error mt-4">
            {deletionErrors[deletionError]}
          </p>
        )}

        {diary && (
          <div className="diary-toolbar">
            <button
              ref={filterButton}
              type="button"
              aria-disabled={reviewingMutation}
              onClick={event => {
                if (reviewingMutation) return;
                event.currentTarget.focus();
                setFilterDraft(request.filters);
              }}
              className="app-button"
            >
              <FunnelIcon aria-hidden="true" className="h-5 w-5" />
              Filtros
            </button>
            <div className="app-muted text-sm">
              <p>{filters.sortDir === "asc" ? "Más antiguas primero" : "Más nuevas primero"}</p>
              {filtered && <p>Filtros aplicados · {filterSummary}</p>}
            </div>
          </div>
        )}

        {diary?.meals.length ? (
          <ul className="diary-list" aria-label="Comidas">
            {diary.meals.map(meal => (
              <li key={meal.id}>
                <button
                  type="button"
                  className="diary-row"
                  aria-disabled={reviewingMutation}
                  onClick={event => {
                    if (reviewingMutation) return;
                    event.currentTarget.focus();
                    setMealForm({ meal });
                  }}
                >
                  <span className="min-w-0">
                    <span className="block font-semibold">{meal.name}</span>
                    <span className="app-muted block text-sm">
                      {typeLabels[meal.type]} · <time dateTime={meal.date}>{formatMealDate(meal.date)}</time>
                    </span>
                    {meal.place && <span className="app-muted mt-1 block text-sm">{meal.place}</span>}
                    {meal.notes && <span className="app-muted mt-1 block text-sm italic">{meal.notes}</span>}
                  </span>
                  <span className="diary-reaction" data-reaction={meal.reaction}>
                    {reactionLabels[meal.reaction]}
                  </span>
                  <ChevronRightIcon aria-hidden="true" className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        ) : filtered && !loading && !error && (
          <div className="diary-no-matches">
            <p>No hay comidas que coincidan con estos filtros.</p>
            <button type="button" className="app-link" onClick={() => {
              filterButton.current?.focus();
              refresh(defaultDiaryFilters);
            }}>Limpiar filtros</button>
          </div>
        )}
      </div>

      {remindersOpen && <MealRemindersDialog userId={userId} initialDraft={remindersOpen.initialDraft} captureRef={captureDialog}
        getFallbackFocus={getFallbackFocus} onClose={() => setRemindersOpen(undefined)} />}
      {accountSettingsOpen && (
        <AccountSettingsDialog
          userId={userId}
          getFallbackFocus={getFallbackFocus}
          onClose={() => setAccountSettingsOpen(false)}
          onPasswordChanged={onCheckSession}
          onRequestDelete={() => {
            setAccountSettingsOpen(false);
            clearDeletionError();
            setAccountConfirmation(true);
          }}
        />
      )}

      {showAccountConfirmation && (
        <DiaryDialog titleId="account-deletion-title" descriptionId="account-deletion-description" submitting={deletingAccount}
          getFallbackFocus={getFallbackFocus} onClose={closeAccountConfirmation}>
          <div className="space-y-4">
            <h2 id="account-deletion-title" className="app-title">Eliminar mi cuenta</h2>
            <p id="account-deletion-description">La baja es definitiva. Tus comidas se conservarán con tu identificador de titular original y perderás el acceso a ellas.</p>
            {deletionError && <p role="alert" className="app-feedback app-error">{deletionErrors[deletionError]}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="app-button" disabled={deletingAccount}
                ref={deletionError === "rejected" ? deletionErrorAction : undefined}
                onClick={closeAccountConfirmation}>Cancelar</button>
              {deletionError === "uncertain" ? (
                <button ref={deletionErrorAction} type="button" className="app-button app-button-primary"
                  onClick={onCheckSession}>Comprobar sesión</button>
              ) : (
                <button type="button" className="app-button app-button-danger" disabled={deletingAccount}
                  onClick={() => void onDeleteAccount(session, expireSession)}>Confirmar baja</button>
              )}
            </div>
            <p role="status" className="sr-only">{deletingAccount ? "Eliminando cuenta…" : ""}</p>
          </div>
        </DiaryDialog>
      )}
      {mealForm && (
        <MealFormDialog
          meal={mealForm.meal}
          initialDraft={mealForm.restored}
          captureRef={captureDialog}
          onClose={() => setMealForm(undefined)}
          getFallbackFocus={getFallbackFocus}
          userId={userId}
          onStart={() => setConfirmation(undefined)}
          onConfirmed={confirmChange}
          onCheckDiary={checkMutation}
          onSessionLost={expireSession}
        />
      )}
      {filterDraft && (
        <DiaryFiltersDialog filters={filterDraft} captureRef={captureDialog} getFallbackFocus={getFallbackFocus} onClose={() => setFilterDraft(undefined)} onApply={next => {
          refresh(next);
          setFilterDraft(undefined);
        }} />
      )}
    </main>
  );
}
