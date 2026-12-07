// lib/server/mailer.ts
//
// SERVER ONLY. Never import this module from client code.
// (`server-only` is not installed in this project, so this comment is the guard.)

import nodemailer from 'nodemailer';

const FROM_NAME = 'Kickoff';

const transporter = nodemailer.createTransport({
  host: 'smtp.gmail.com',
  port: 465,
  secure: true,
  auth: {
    user: process.env.EMAIL_USER ?? '',
    pass: process.env.EMAIL_PASS ?? '',
  },
});

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
}

export async function sendMail({ to, subject, html }: MailMessage): Promise<void> {
  const emailUser = process.env.EMAIL_USER;
  const emailPass = process.env.EMAIL_PASS;

  const missing = [
    ...(emailUser ? [] : ['EMAIL_USER']),
    ...(emailPass ? [] : ['EMAIL_PASS']),
  ];
  if (missing.length > 0) {
    console.error(`[mailer] missing environment variables: ${missing.join(', ')}`);
    throw new Error('Mailer is not configured.');
  }

  await transporter.sendMail({
    from: `"${FROM_NAME}" <${emailUser}>`,
    to,
    subject,
    html,
  });
}
