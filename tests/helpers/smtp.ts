import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { SMTPServer } from "smtp-server";

export type CapturedEmail = { from: string; to: string[]; text: string };

export async function testCertificates() {
  const directory = await mkdtemp(join(tmpdir(), "whatmeal-smtp-"));
  const certificatePath = join(directory, "cert.pem");
  const keyPath = join(directory, "key.pem");
  const cleanup = () => rm(directory, { recursive: true, force: true });
  try {
    await promisify(execFile)("openssl", [
      "req", "-x509", "-nodes", "-newkey", "rsa:2048", "-days", "1",
      "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1",
      "-keyout", keyPath, "-out", certificatePath,
    ]);
    return { certificatePath, certificate: await readFile(certificatePath, "utf8"), key: await readFile(keyPath), cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

export function resetLink(email: CapturedEmail): URL {
  // Undo the soft wraps and encoded equals sign in the generated plain-text MIME body.
  const text = email.text.replace(/=\r?\n/g, "").replaceAll("=3D", "=");
  const link = text.match(/^https:\/\/[^\s]+/m)?.[0];
  if (!link) throw new Error("Missing reset link in captured email");
  return new URL(link);
}

export async function smtpReceiver(onMessage: (email: CapturedEmail) => void | Promise<void>) {
  const keys = await testCertificates();
  const server = new SMTPServer({
    key: keys.key,
    cert: keys.certificate,
    authOptional: true,
    disabledCommands: ["AUTH"],
    disableReverseLookup: true,
    onData(stream, session, callback) {
      let text = "";
      stream.setEncoding("utf8");
      stream.on("data", chunk => { text += chunk; });
      stream.on("end", () => {
        const from = session.envelope.mailFrom;
        Promise.resolve().then(() => onMessage({
          from: from ? from.address : "",
          to: session.envelope.rcptTo.map(recipient => recipient.address),
          text,
        })).then(() => callback(), (error: Error) => callback(error));
      });
    },
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.server.address();
    if (!address || typeof address === "string") throw new Error("SMTP test receiver did not get a port");
    return {
      port: address.port,
      certificate: keys.certificate,
      certificatePath: keys.certificatePath,
      async close() {
        try { await new Promise<void>(resolve => server.close(resolve)); }
        finally { await keys.cleanup(); }
      },
    };
  } catch (error) {
    server.close();
    await keys.cleanup();
    throw error;
  }
}
