export type AuthMode = 'login' | 'register' | 'recover' | 'new-password' | 'magic';

export type AuthFormInput = {
  mode: AuthMode;
  email: string;
  password: string;
  confirmPassword?: string;
  name?: string;
};

export type SupabaseAuthLike = {
  signInWithPassword: (credentials: { email: string; password: string }) => Promise<{
    data?: { session?: unknown; user?: unknown };
    error: { message?: string; status?: number } | null;
  }>;
  signUp: (credentials: {
    email: string;
    password: string;
    options?: { emailRedirectTo?: string; data?: Record<string, unknown> };
  }) => Promise<{
    data?: { session?: unknown; user?: unknown };
    error: { message?: string; status?: number } | null;
  }>;
  resetPasswordForEmail: (
    email: string,
    options?: { redirectTo?: string }
  ) => Promise<{
    error: { message?: string; status?: number } | null;
  }>;
  updateUser: (attributes: { password: string }) => Promise<{
    error: { message?: string; status?: number } | null;
  }>;
  signInWithOtp: (credentials: {
    email: string;
    options?: { emailRedirectTo?: string; shouldCreateUser?: boolean };
  }) => Promise<{
    error: { message?: string; status?: number } | null;
  }>;
};

export type AuthActionResult =
  | { ok: true; closeModal: boolean; notice?: string }
  | { ok: false; error: string };

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidEmail(value: string): boolean {
  const email = normalizeEmail(value);
  return email.length > 0 && email.length <= 254 && EMAIL_RE.test(email);
}

export function validateAuthInput(input: AuthFormInput): string | null {
  const email = normalizeEmail(input.email);
  const password = input.password ?? '';
  const confirm = input.confirmPassword ?? '';

  if (input.mode !== 'new-password' && !isValidEmail(email)) {
    return 'Informe um e-mail válido.';
  }

  if (input.mode === 'login') {
    if (!password || password.length > MAX_PASSWORD_LENGTH) {
      return 'Informe sua senha para entrar.';
    }
    return null;
  }

  if (input.mode === 'register' || input.mode === 'new-password') {
    if (password.length < MIN_PASSWORD_LENGTH) {
      return `A senha precisa ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`;
    }
    if (password.length > MAX_PASSWORD_LENGTH) {
      return `A senha deve ter no máximo ${MAX_PASSWORD_LENGTH} caracteres.`;
    }
    if (password !== confirm) {
      return 'As senhas não conferem. Verifique e tente novamente.';
    }
    if (input.mode === 'register' && input.name && input.name.trim().length > 60) {
      return 'O nome deve ter no máximo 60 caracteres.';
    }
  }

  return null;
}

export function isRecoveryReturnUrl(hash: string, search = ''): boolean {
  const hashParams = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const searchParams = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  return hashParams.get('type') === 'recovery' || searchParams.get('type') === 'recovery';
}

export function mapAuthError(
  mode: AuthMode,
  error: { message?: string; status?: number } | null | undefined
): string {
  if (!error) return 'Não foi possível continuar. Tente novamente.';
  const status = error.status ?? 0;
  const msg = (error.message ?? '').toLowerCase();

  if (status === 429 || /rate limit|too many/i.test(msg)) {
    return 'Muitas tentativas. Aguarde um instante e tente novamente.';
  }
  if (status >= 500) {
    return 'O serviço de acesso está temporariamente indisponível. Tente novamente em instantes.';
  }
  if (mode === 'login') {
    if (/email not confirmed/i.test(msg)) {
      return 'Confirme seu e-mail pelo link enviado antes de entrar.';
    }
    return 'E-mail ou senha inválidos.';
  }
  if (mode === 'new-password') {
    if (/same password|different from the old/i.test(msg)) {
      return 'Escolha uma senha diferente da anterior.';
    }
    return 'Não foi possível alterar a senha. Solicite um novo link de recuperação se o atual expirou.';
  }
  return 'Não foi possível concluir a solicitação. Confira os dados e tente novamente.';
}

export async function executeAuthAction(
  auth: SupabaseAuthLike,
  input: AuthFormInput,
  redirectTo: string
): Promise<AuthActionResult> {
  const validationError = validateAuthInput(input);
  if (validationError) {
    return { ok: false, error: validationError };
  }

  const email = normalizeEmail(input.email);
  const password = input.password;
  const name = input.name?.trim();

  if (input.mode === 'login') {
    const { error } = await auth.signInWithPassword({ email, password });
    if (error) return { ok: false, error: mapAuthError('login', error) };
    return { ok: true, closeModal: true };
  }

  if (input.mode === 'new-password') {
    const { error } = await auth.updateUser({ password });
    if (error) return { ok: false, error: mapAuthError('new-password', error) };
    return {
      ok: true,
      closeModal: true,
      notice: 'Senha atualizada com sucesso!',
    };
  }

  if (input.mode === 'register') {
    const { data, error } = await auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: redirectTo,
        ...(name ? { data: { name } } : {}),
      },
    });
    if (error && (error.status === 429 || (error.status ?? 0) >= 500 || /password/i.test(error.message ?? ''))) {
      return { ok: false, error: mapAuthError('register', error) };
    }
    if (!error && data?.session) {
      return { ok: true, closeModal: true };
    }
    // Never disclose whether an email is already registered.
    return {
      ok: true,
      closeModal: false,
      notice:
        'Se este e-mail puder receber o link, confira sua caixa de entrada e o spam para confirmar seu cadastro.',
    };
  }

  if (input.mode === 'recover') {
    const { error } = await auth.resetPasswordForEmail(email, { redirectTo });
    if (error && (error.status === 429 || (error.status ?? 0) >= 500)) {
      return { ok: false, error: mapAuthError('recover', error) };
    }
    // Never disclose whether an account exists for the supplied address.
    return {
      ok: true,
      closeModal: false,
      notice:
        'Se existir uma conta com este e-mail, enviamos um link para redefinir sua senha. Confira sua caixa de entrada e o spam e abra o link neste navegador.',
    };
  }

  const { error } = await auth.signInWithOtp({
    email,
    options: { emailRedirectTo: redirectTo, shouldCreateUser: false },
  });
  if (error && (error.status === 429 || (error.status ?? 0) >= 500)) {
    return { ok: false, error: mapAuthError('magic', error) };
  }
  return {
    ok: true,
    closeModal: false,
    notice:
      'Se este e-mail puder receber o link de acesso, confira sua caixa de entrada e o spam.',
  };
}
