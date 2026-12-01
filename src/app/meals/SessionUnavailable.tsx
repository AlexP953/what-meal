import AccessScreen from "../components/AccessScreen";
import type { Ref } from "react";

export default function SessionUnavailable({ retry, notice, noticeRef }: {
  retry?: () => void;
  notice?: string;
  noticeRef?: Ref<HTMLParagraphElement>;
}) {
  return (
    <AccessScreen title="Diario de comidas" description="Comprueba tu sesión para volver al diario.">
      <p role="alert" ref={noticeRef} tabIndex={noticeRef ? -1 : undefined} className="app-feedback app-error mt-4">
        {notice && `${notice} `}No pudimos verificar tu sesión. El servicio no está disponible en este momento.
      </p>
      <form action="/meals" className="mt-4" onSubmit={retry ? event => {
        event.preventDefault();
        retry();
      } : undefined}>
        <button type="submit" className="app-button app-button-primary">Volver a comprobar la sesión</button>
      </form>
    </AccessScreen>
  );
}
