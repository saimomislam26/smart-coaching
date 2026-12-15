/** Everything the EmailJS template receives. The template (see emailjs-template.html) decides how it looks. */
export interface EmailParams {
  to_email: string; to_name: string; subject: string; headline: string; message: string;
  code?: string; code_label?: string; action_url?: string; action_label?: string; footer: string; app_name: string;
}

export interface EmailSender { send(p: EmailParams): Promise<void> }

export interface EmailJsConfig { serviceId: string; templateId: string; publicKey: string; privateKey: string; apiUrl?: string; timeoutMs?: number }

/**
 * EmailJS REST API (server side). Needs, in the EmailJS dashboard: an email service, one template using the variables above,
 * and Account → Security → "Allow EmailJS API for non-browser applications" switched ON (the private key is used for that).
 */
export class EmailJsSender implements EmailSender {
  constructor(private c: EmailJsConfig) {}

  async send(p: EmailParams): Promise<void> {
    const url = this.c.apiUrl ?? 'https://api.emailjs.com/api/v1.0/email/send';
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ service_id: this.c.serviceId, template_id: this.c.templateId, user_id: this.c.publicKey, accessToken: this.c.privateKey, template_params: p }),
        signal: AbortSignal.timeout(this.c.timeoutMs ?? 10_000),
      });
    } catch (e) { throw new Error(`emailjs unreachable: ${(e as Error).message}`); }
    if (!res.ok) {
      const body = (await res.text().catch(() => '')).slice(0, 200);
      // 4xx = our configuration or the template is wrong (retrying will not help but is harmless); 5xx = their side
      throw new Error(`emailjs refused the message (${res.status}): ${body}`);
    }
  }

  static fromEnv(env = process.env): EmailJsSender | null {
    const { EMAILJS_SERVICE_ID: s, EMAILJS_TEMPLATE_ID: t, EMAILJS_PUBLIC_KEY: pub, EMAILJS_PRIVATE_KEY: priv } = env;
    if (!s || !t || !pub || !priv) return null;
    return new EmailJsSender({ serviceId: s, templateId: t, publicKey: pub, privateKey: priv, apiUrl: env.EMAILJS_API_URL });
  }
}
