import nodemailer, { type Transporter } from 'nodemailer';
import type { EmailContent } from './templates';

/**
 * SMTP sender for Mailpit (§3.2, §7.8). Mailpit accepts unauthenticated SMTP on port 1025 and shows
 * every message in its web UI at :8025. When Mailpit is down, `send` rejects and BullMQ retries the
 * job, so the email is delivered once Mailpit is back (EC-P6-13).
 */

export interface MailerOptions {
  host: string;
  port: number;
  from: string;
}

export interface Mailer {
  send(to: string, content: EmailContent): Promise<void>;
  close(): void;
}

export function createMailer(opts: MailerOptions): Mailer {
  const transport: Transporter = nodemailer.createTransport({
    host: opts.host,
    port: opts.port,
    secure: false,
    // Mailpit speaks plain SMTP; no STARTTLS/auth is required in development.
    ignoreTLS: true,
  });

  return {
    async send(to: string, content: EmailContent): Promise<void> {
      await transport.sendMail({
        from: opts.from,
        to,
        subject: content.subject,
        text: content.text,
        html: content.html,
      });
    },
    close(): void {
      transport.close();
    },
  };
}
