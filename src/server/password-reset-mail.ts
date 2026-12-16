import "server-only";
import nodemailer from "password-reset-nodemailer";
import type { getPasswordResetMailConfig } from "@/server/config";
import { RESET_LIFETIME_MINUTES } from "@/server/password-reset-store";

type MailConfig = NonNullable<ReturnType<typeof getPasswordResetMailConfig>>;
type SmtpError = Error & {
  code?: string | number;
  responseCode?: string | number;
  command?: string;
};

function smtpFailure(error: unknown, config: MailConfig) {
  const details = error as SmtpError;
  const metadata = [
    ["code", details.code],
    ["responseCode", details.responseCode],
    ["command", details.command],
  ]
    .filter(([, value]) => typeof value === "string" || typeof value === "number")
    .map(([key, value]) => `${key}=${String(value).replace(/[\r\n]/g, " ")}`)
    .join(" ");

  return new Error([
    "Password reset SMTP delivery failed",
    `host=${config.host}`,
    `port=${config.port}`,
    `secure=${config.secure}`,
    `auth=${config.auth ? "enabled" : "disabled"}`,
    metadata,
  ].filter(Boolean).join(" "));
}

export async function sendPasswordResetEmail(config: MailConfig, email: string, token: string) {
  const link = new URL("/reset-password", config.origin);
  link.hash = new URLSearchParams({ token }).toString();

  try {
    const transport = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      requireTLS: !config.secure,
      auth: config.auth,
      connectionTimeout: 5_000,
      greetingTimeout: 5_000,
      socketTimeout: 8_000,
      dnsTimeout: 5_000,
      disableFileAccess: true,
      disableUrlAccess: true,
    });

    await transport.sendMail({
      from: { name: config.fromName, address: config.from },
      replyTo: config.replyTo,
      to: email,
      subject: "Recupera tu contraseña de What Meal",
      text: [
        "Usa este enlace para cambiar tu contraseña de What Meal:",
        "",
        link.href,
        "",
        `El enlace caduca en ${RESET_LIFETIME_MINUTES} minutos y se puede usar una sola vez.`,
        "Si no solicitaste el cambio, puedes ignorar este correo.",
      ].join("\n"),
    });
  } catch (error) {
    // Keep provider diagnostics without logging credentials or SMTP response bodies.
    throw smtpFailure(error, config);
  }
}
