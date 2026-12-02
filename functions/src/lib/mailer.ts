import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import type { SmtpSettings } from "@apppages/shared";

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text?: string;
}

export function createTransport(smtp: SmtpSettings): Transporter {
  return nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: {
      user: smtp.username,
      pass: smtp.password,
    },
  });
}

export async function sendMail(smtp: SmtpSettings, message: MailMessage): Promise<void> {
  const transport = createTransport(smtp);
  await transport.sendMail({
    from: `"${smtp.fromName}" <${smtp.fromEmail}>`,
    to: message.to,
    subject: message.subject,
    html: message.html,
    text: message.text,
  });
}

export async function verifySmtp(smtp: SmtpSettings): Promise<{ success: boolean; error?: string }> {
  try {
    const transport = createTransport(smtp);
    await transport.verify();
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message || "Connection failed" };
  }
}
