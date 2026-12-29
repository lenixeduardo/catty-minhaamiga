import React, { useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Eye, EyeOff } from 'lucide-react';
import { CattyModal } from './CattyModal';
import {
  executeAuthAction,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  type AuthMode,
} from './auth-validation';

const TITLES: Record<AuthMode, string> = {
  login: 'Entrar na Catty',
  register: 'Criar conta',
  recover: 'Esqueci minha senha',
  'new-password': 'Definir nova senha',
  magic: 'Entrar por link',
};

const SUBMIT_LABELS: Record<AuthMode, string> = {
  login: 'Entrar',
  register: 'Criar conta',
  recover: 'Enviar link de recuperação',
  'new-password': 'Salvar nova senha',
  magic: 'Enviar link de acesso',
};

const SUBTITLES: Record<AuthMode, string> = {
  login: 'Use seu e-mail e senha para praticar inglês com a Catty.',
  register: 'Crie sua conta gratuita para salvar sessões e praticar de qualquer lugar.',
  recover: 'Informe o e-mail da sua conta para receber o link de redefinição de senha.',
  'new-password': 'Escolha uma nova senha com pelo menos 8 caracteres.',
  magic: 'Receba um link de acesso único no seu e-mail, sem digitar senha.',
};

type CattyAuthProps = {
  supabase: SupabaseClient | null;
  initialMode?: AuthMode;
  recovery?: boolean;
  onClose: (notice?: string) => void;
  onCancelRecovery?: () => void;
};

export function CattyAuth({
  supabase,
  initialMode = 'login',
  recovery = false,
  onClose,
  onCancelRecovery,
}: CattyAuthProps) {
  const [mode, setMode] = useState<AuthMode>(recovery ? 'new-password' : initialMode);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const busy = useRef(false);

  useEffect(() => {
    if (recovery) {
      setMode('new-password');
      setPassword('');
      setConfirmPassword('');
      setNotice('');
      setError('');
    }
  }, [recovery]);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setPassword('');
    setConfirmPassword('');
    setShowPassword(false);
    setNotice('');
    setError('');
  };

  const handleClose = () => {
    if (busy.current) return;
    if (recovery && onCancelRecovery) {
      onCancelRecovery();
    } else {
      onClose();
    }
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy.current) return;
    setNotice('');
    setError('');

    if (!navigator.onLine) {
      setError('Você está offline. Conecte-se à internet para continuar.');
      return;
    }
    if (!supabase) {
      setError('Configure as variáveis VITE_SUPABASE_* para ativar o acesso com conta.');
      return;
    }

    busy.current = true;
    setPending(true);
    try {
      const redirectTo = new URL('/', window.location.origin).href;
      const result = await executeAuthAction(
        supabase.auth,
        { mode, email, password, confirmPassword, name },
        redirectTo
      );
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (result.closeModal) {
        onClose(result.notice);
        return;
      }
      setNotice(result.notice ?? 'Confira seu e-mail para continuar.');
      setPassword('');
      setConfirmPassword('');
    } catch (e) {
      setError(
        e instanceof Error && !(e instanceof TypeError)
          ? e.message
          : 'Não foi possível continuar. Confira sua conexão e tente novamente.'
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  };

  const needsPassword = mode === 'login' || mode === 'register' || mode === 'new-password';
  const needsConfirm = mode === 'register' || mode === 'new-password';

  return (
    <CattyModal id="catty-auth-title" title={TITLES[mode]} onClose={handleClose}>
      <p className="catty-auth-subtitle">{SUBTITLES[mode]}</p>

      <form className="catty-auth-form" onSubmit={handleSubmit} noValidate>
        {mode === 'register' && (
          <label>
            Nome (opcional)
            <input
              type="text"
              name="name"
              autoComplete="name"
              placeholder="Como a Catty pode te chamar"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              disabled={pending}
            />
          </label>
        )}

        {mode !== 'new-password' && (
          <label>
            E-mail
            <input
              type="email"
              name="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="voce@exemplo.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              maxLength={254}
              required
              disabled={pending}
            />
          </label>
        )}

        {needsPassword && (
          <label>
            <span className="catty-field-row">
              <span>{mode === 'new-password' ? 'Nova senha' : 'Senha'}</span>
              {mode === 'login' && (
                <button
                  type="button"
                  className="catty-link-button"
                  disabled={pending}
                  onClick={() => switchMode('recover')}
                >
                  Esqueci minha senha
                </button>
              )}
            </span>
            <span className="catty-password-wrap">
              <input
                type={showPassword ? 'text' : 'password'}
                name="password"
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                placeholder={
                  mode === 'login'
                    ? 'Sua senha'
                    : `Mínimo de ${MIN_PASSWORD_LENGTH} caracteres`
                }
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={mode === 'login' ? 1 : MIN_PASSWORD_LENGTH}
                maxLength={MAX_PASSWORD_LENGTH}
                required
                disabled={pending}
              />
              <button
                type="button"
                className="catty-password-toggle"
                aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                onClick={() => setShowPassword((v) => !v)}
                disabled={pending}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </span>
          </label>
        )}

        {needsConfirm && (
          <label>
            {mode === 'new-password' ? 'Confirmar nova senha' : 'Confirmar senha'}
            <input
              type={showPassword ? 'text' : 'password'}
              name="confirmPassword"
              autoComplete="new-password"
              placeholder="Repita a senha"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              minLength={MIN_PASSWORD_LENGTH}
              maxLength={MAX_PASSWORD_LENGTH}
              required
              disabled={pending}
            />
          </label>
        )}

        <button className="text-button catty-auth-submit" type="submit" disabled={pending}>
          {pending ? 'Aguarde…' : SUBMIT_LABELS[mode]}
        </button>
      </form>

      {notice && (
        <p className="catty-auth-notice" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="catty-auth-error" role="alert">
          {error}
        </p>
      )}

      {!recovery && (
        <div className="catty-auth-footer">
          {mode === 'login' && (
            <>
              <button
                type="button"
                className="catty-secondary-button"
                disabled={pending}
                onClick={() => switchMode('register')}
              >
                Não tem conta? Criar conta
              </button>
              <button
                type="button"
                className="catty-link-button"
                disabled={pending}
                onClick={() => switchMode('magic')}
              >
                Prefere entrar por link no e-mail?
              </button>
            </>
          )}
          {mode === 'register' && (
            <button
              type="button"
              className="catty-secondary-button"
              disabled={pending}
              onClick={() => switchMode('login')}
            >
              Já tem conta? Entrar
            </button>
          )}
          {(mode === 'recover' || mode === 'magic') && (
            <div className="catty-auth-actions">
              <button
                type="button"
                className="catty-secondary-button"
                disabled={pending}
                onClick={() => switchMode('login')}
              >
                Voltar para Entrar
              </button>
              <button
                type="button"
                className="catty-link-button"
                disabled={pending}
                onClick={() => switchMode('register')}
              >
                Criar conta
              </button>
            </div>
          )}
        </div>
      )}
    </CattyModal>
  );
}
