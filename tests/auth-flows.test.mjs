import test from 'node:test';
import assert from 'node:assert/strict';
import {
  executeAuthAction,
  isRecoveryReturnUrl,
  mapAuthError,
  validateAuthInput,
} from '../src/auth-validation.ts';

function createMockAuth(overrides = {}) {
  const calls = [];
  const auth = {
    async signInWithPassword(payload) {
      calls.push(['signInWithPassword', payload]);
      return overrides.signInWithPassword
        ? overrides.signInWithPassword(payload)
        : { data: { session: { access_token: 'tok' } }, error: null };
    },
    async signUp(payload) {
      calls.push(['signUp', payload]);
      return overrides.signUp
        ? overrides.signUp(payload)
        : { data: { user: { id: 'u1' }, session: null }, error: null };
    },
    async resetPasswordForEmail(email, options) {
      calls.push(['resetPasswordForEmail', email, options]);
      return overrides.resetPasswordForEmail
        ? overrides.resetPasswordForEmail(email, options)
        : { error: null };
    },
    async updateUser(payload) {
      calls.push(['updateUser', payload]);
      return overrides.updateUser ? overrides.updateUser(payload) : { error: null };
    },
    async signInWithOtp(payload) {
      calls.push(['signInWithOtp', payload]);
      return overrides.signInWithOtp ? overrides.signInWithOtp(payload) : { error: null };
    },
  };
  return { auth, calls };
}

test('valida e-mail, senha mínima e confirmação no cadastro e na nova senha', () => {
  assert.match(
    validateAuthInput({ mode: 'register', email: 'invalido', password: 'Password123', confirmPassword: 'Password123' }) ?? '',
    /e-mail válido/
  );
  assert.match(
    validateAuthInput({ mode: 'register', email: 'ana@example.com', password: '123', confirmPassword: '123' }) ?? '',
    /pelo menos 8 caracteres/
  );
  assert.match(
    validateAuthInput({ mode: 'register', email: 'ana@example.com', password: 'Password123', confirmPassword: 'Different123' }) ?? '',
    /não conferem/
  );
  assert.equal(
    validateAuthInput({ mode: 'register', email: 'Ana@Example.com', password: 'Password123', confirmPassword: 'Password123', name: 'Ana' }),
    null
  );
  assert.match(
    validateAuthInput({ mode: 'new-password', email: '', password: 'Password123', confirmPassword: 'OtherPassword' }) ?? '',
    /não conferem/
  );
  assert.equal(
    validateAuthInput({ mode: 'new-password', email: '', password: 'Password123', confirmPassword: 'Password123' }),
    null
  );
});

test('detecta retorno de link de recuperação de senha na URL', () => {
  assert.equal(isRecoveryReturnUrl('#access_token=abc&type=recovery', ''), true);
  assert.equal(isRecoveryReturnUrl('', '?type=recovery'), true);
  assert.equal(isRecoveryReturnUrl('#access_token=abc&type=signup', ''), false);
  assert.equal(isRecoveryReturnUrl('', ''), false);
});

test('cadastro envia emailRedirectTo, metadado de nome e não enumera contas', async () => {
  const { auth, calls } = createMockAuth();
  const res = await executeAuthAction(
    auth,
    {
      mode: 'register',
      email: '  NovaConta@Example.com ',
      password: 'StrongPassword1',
      confirmPassword: 'StrongPassword1',
      name: '  Maria  ',
    },
    'https://catty.example/'
  );
  assert.equal(res.ok, true);
  assert.equal(res.closeModal, false);
  assert.match(res.notice ?? '', /caixa de entrada/i);
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 'signUp');
  assert.deepEqual(calls[0][1], {
    email: 'novaconta@example.com',
    password: 'StrongPassword1',
    options: {
      emailRedirectTo: 'https://catty.example/',
      data: { name: 'Maria' },
    },
  });
});

test('cadastro com sessão imediata fecha o modal conectado', async () => {
  const { auth } = createMockAuth({
    signUp: async () => ({ data: { session: { access_token: 'abc' } }, error: null }),
  });
  const res = await executeAuthAction(
    auth,
    { mode: 'register', email: 'auto@example.com', password: 'StrongPassword1', confirmPassword: 'StrongPassword1' },
    'https://catty.example/'
  );
  assert.deepEqual(res, { ok: true, closeModal: true });
});

test('esqueci minha senha chama resetPasswordForEmail com mensagem neutra anti-enumeração', async () => {
  const { auth, calls } = createMockAuth({
    resetPasswordForEmail: async () => ({ error: { status: 400, message: 'User not found' } }),
  });
  const res = await executeAuthAction(
    auth,
    { mode: 'recover', email: 'alguem@example.com', password: '' },
    'https://catty.example/'
  );
  assert.equal(res.ok, true);
  assert.equal(res.closeModal, false);
  assert.match(res.notice ?? '', /Se existir uma conta/);
  assert.deepEqual(calls[0], ['resetPasswordForEmail', 'alguem@example.com', { redirectTo: 'https://catty.example/' }]);
});

test('definir nova senha chama updateUser e trata link expirado ou senha repetida', async () => {
  const okMock = createMockAuth();
  const okRes = await executeAuthAction(
    okMock.auth,
    { mode: 'new-password', email: '', password: 'NewPassword123', confirmPassword: 'NewPassword123' },
    'https://catty.example/'
  );
  assert.equal(okRes.ok, true);
  assert.equal(okRes.closeModal, true);
  assert.match(okRes.notice ?? '', /Senha atualizada/);
  assert.deepEqual(okMock.calls[0], ['updateUser', { password: 'NewPassword123' }]);

  const expiredMock = createMockAuth({
    updateUser: async () => ({ error: { status: 401, message: 'Auth session missing' } }),
  });
  const expiredRes = await executeAuthAction(
    expiredMock.auth,
    { mode: 'new-password', email: '', password: 'NewPassword123', confirmPassword: 'NewPassword123' },
    'https://catty.example/'
  );
  assert.equal(expiredRes.ok, false);
  assert.match(expiredRes.error, /Solicite um novo link/);

  assert.match(
    mapAuthError('new-password', { status: 422, message: 'New password should be different from the old password.' }),
    /diferente da anterior/
  );
});

test('login com senha trata credenciais inválidas, e-mail não confirmado e rate limit', async () => {
  const okMock = createMockAuth();
  const okRes = await executeAuthAction(
    okMock.auth,
    { mode: 'login', email: 'user@example.com', password: 'secret' },
    'https://catty.example/'
  );
  assert.deepEqual(okRes, { ok: true, closeModal: true });

  const invalidMock = createMockAuth({
    signInWithPassword: async () => ({ error: { status: 400, message: 'Invalid login credentials' } }),
  });
  const invalidRes = await executeAuthAction(
    invalidMock.auth,
    { mode: 'login', email: 'user@example.com', password: 'wrong' },
    'https://catty.example/'
  );
  assert.equal(invalidRes.ok, false);
  assert.match(invalidRes.error, /E-mail ou senha inválidos/);

  assert.match(mapAuthError('login', { status: 400, message: 'Email not confirmed' }), /Confirme seu e-mail/);
  assert.match(mapAuthError('recover', { status: 429, message: 'Too many requests' }), /Muitas tentativas/);
});
