import { getCACertificates, setDefaultCACertificates } from "node:tls";
import { expect, it } from "vitest";
import { getPasswordResetMailConfig } from "@/server/config";
import { sendPasswordResetEmail } from "@/server/password-reset-mail";
import { type CapturedEmail, resetLink, smtpReceiver } from "../helpers/smtp";

it("sends a plain-text link over verified STARTTLS and sanitizes SMTP rejections", async () => {
  const messages: CapturedEmail[] = [];
  const token = "test-token";
  const receiver = await smtpReceiver(email => {
    messages.push(email);
    if (messages.length === 2) throw new Error(`SMTP quoted private body ${token}`);
  });
  const defaultCertificates = getCACertificates("default");
  try {
    const config = getPasswordResetMailConfig({
      AUTH_URL: "https://whatmeal.example",
      PASSWORD_RESET_FROM: "sender@example.com",
      PASSWORD_RESET_FROM_NAME: "WhatMeal Soporte",
      PASSWORD_RESET_REPLY_TO: "support@example.com",
      PASSWORD_RESET_SMTP_HOST: "127.0.0.1",
      PASSWORD_RESET_SMTP_PORT: String(receiver.port),
    });
    if (!config) throw new Error("Test mail configuration was disabled");
    await expect(sendPasswordResetEmail(config, "recipient@example.com", token)).rejects.toThrow(/^Password reset SMTP delivery failed /);
    expect(messages).toHaveLength(0);

    setDefaultCACertificates([...defaultCertificates, receiver.certificate]);
    await sendPasswordResetEmail(config, "recipient@example.com", token);

    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({ from: "sender@example.com", to: ["recipient@example.com"] });
    expect(messages[0].text).toMatch(/^From: WhatMeal Soporte <sender@example.com>\r?$/m);
    expect(messages[0].text).toMatch(/^Reply-To: support@example.com\r?$/m);
    expect(messages[0].text).toContain("30 minutos");
    const link = resetLink(messages[0]);
    expect(link.origin).toBe("https://whatmeal.example");
    expect(link.pathname).toBe("/reset-password");
    expect(link.search).toBe("");
    expect(new URLSearchParams(link.hash.slice(1)).get("token") === token).toBe(true);
    await expect(sendPasswordResetEmail(config, "recipient@example.com", token)).rejects.toThrow(/^Password reset SMTP delivery failed /);
  } finally {
    setDefaultCACertificates(defaultCertificates);
    await receiver.close();
  }
}, 15_000);
