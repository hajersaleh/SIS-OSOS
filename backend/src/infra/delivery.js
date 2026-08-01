/**
 * @file infra/delivery.js
 * @description Outbound delivery adapters for Email and SMS behind a common
 * interface, selected by environment:
 *
 *   EMAIL_MODE = 'smtp' | 'dev'   (default 'dev')
 *   SMS_MODE   = 'gateway' | 'dev' (default 'dev')
 *
 * 'dev' adapters log the message and report success — safe for local work on
 * AHMED-SPECTRE with no SMTP/SMS credentials. The 'smtp' adapter lazy-imports
 * nodemailer only when configured, so it is an optional dependency; the
 * 'gateway' SMS adapter is a stub to be pointed at the institution's provider.
 *
 * Every attempt is recorded in IntegrationLog by the workers via the engine's
 * NotificationLog — adapters only send.
 */

/**
 * @typedef {{ ok: true } | { ok: false, error: string }} DeliveryResult
 */

/**
 * Send an email.
 * @param {{ to: string, subject: string, body: string }} msg
 * @returns {Promise<DeliveryResult>}
 */
export async function sendEmail({ to, subject, body }) {
  const mode = (process.env.EMAIL_MODE || 'dev').toLowerCase();

  if (mode === 'smtp') {
    try {
      const { default: nodemailer } = await import('nodemailer');
      const transport = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT) || 587,
        secure: String(process.env.SMTP_SECURE).toLowerCase() === 'true',
        auth: process.env.SMTP_USER
          ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
          : undefined,
      });
      await transport.sendMail({
        from: process.env.SMTP_FROM || 'sis@localhost',
        to,
        subject,
        html: body,
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  // dev adapter: log-only success
  // eslint-disable-next-line no-console
  console.log(`[delivery:email:dev] to=${to} subject="${subject}" (${body.length} chars)`);
  return { ok: true };
}

/**
 * Send an SMS.
 * @param {{ to: string, body: string }} msg
 * @returns {Promise<DeliveryResult>}
 */
export async function sendSms({ to, body }) {
  const mode = (process.env.SMS_MODE || 'dev').toLowerCase();

  if (mode === 'gateway') {
    // Institution-specific gateway adapter lands with the Integrations work
    // package; wire the HTTP call here (POST SMS_GATEWAY_URL with SMS_API_KEY).
    return { ok: false, error: 'SMS gateway adapter not configured (SMS_MODE=gateway)' };
  }

  // eslint-disable-next-line no-console
  console.log(`[delivery:sms:dev] to=${to} (${body.length} chars)`);
  return { ok: true };
}

export default { sendEmail, sendSms };
