import type { Express, Request } from 'express';
import { createClient } from '@supabase/supabase-js';

type Options = {
  url?: string;
  publicKey?: string;
  serviceKey?: string;
  clientIp: (req: Request) => string;
  allowedOrigin: (origin?: string) => boolean;
};

const invalid = 'Usuário ou senha inválidos.';
const unavailable = 'O login está temporariamente indisponível. Tente novamente em instantes.';
const authOptions = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  global: { fetch: (input: RequestInfo | URL, init?: RequestInit) => fetch(input, {
    ...init, signal: init?.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000),
  }) },
};

export function registerPasswordAuth(app: Express, opts: Options): void {
  const windows = new Map<string, { count: number; until: number }>();
  app.post('/api/auth/password', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (req.headers.origin && !opts.allowedOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Origem não permitida.' }); return;
    }
    const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
    const password = req.body?.password;
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(username);
    if (username.length > 254 || (!isEmail && !/^[a-z0-9_]{3,24}$/.test(username)) ||
        typeof password !== 'string' || password.length < 1 || password.length > 1024) {
      res.status(400).json({ error: 'Preencha usuário e senha válidos.' }); return;
    }
    const now = Date.now();
    const key = opts.clientIp(req) || 'unknown';
    for (const [ip, window] of windows) if (window.until <= now) windows.delete(ip);
    const current = windows.get(key);
    if ((current && current.count >= 12) || (!current && windows.size >= 4096)) {
      res.setHeader('Retry-After', String(current ? Math.max(1, Math.ceil((current.until - now) / 1000)) : 60));
      res.status(429).json({ error: 'Muitas tentativas. Aguarde um instante e tente novamente.' }); return;
    }
    if (current) current.count++;
    else windows.set(key, { count: 1, until: now + 60_000 });
    if (!opts.url || !opts.publicKey || (!isEmail && !opts.serviceKey)) {
      res.status(503).json({ error: unavailable }); return;
    }
    try {
      let email = username;
      if (!isEmail) {
        const admin = createClient(opts.url, opts.serviceKey!, authOptions);
        const { data, error } = await admin.from('catty_profiles').select('user_id').eq('username', username).maybeSingle();
        if (error) { res.status(503).json({ error: unavailable }); return; }
        if (data?.user_id) {
          const identity = await admin.auth.admin.getUserById(data.user_id);
          if (identity.error && identity.error.status !== 404) { res.status(503).json({ error: unavailable }); return; }
          if (identity.data?.user?.email && identity.data.user.email_confirmed_at) email = identity.data.user.email;
          else email = 'unmapped@auth-invalid.invalid';
        } else email = 'unmapped@auth-invalid.invalid';
      }
      // Never share an Auth client across requests: sign-in assigns a session to the client.
      const auth = createClient(opts.url, opts.publicKey, authOptions);
      const { data, error } = await auth.auth.signInWithPassword({ email, password });
      if (error && (error.status === 429 || !error.status || error.status >= 500)) {
        res.status(503).json({ error: unavailable }); return;
      }
      if (error || !data.session || !data.user?.email_confirmed_at || (!isEmail && email === 'unmapped@auth-invalid.invalid')) {
        res.status(401).json({ error: invalid }); return;
      }
      res.json({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
    } catch {
      res.status(503).json({ error: unavailable });
    }
  });
}
