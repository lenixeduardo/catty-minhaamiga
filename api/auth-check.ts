import { createClient } from '@supabase/supabase-js';

function getAuthClient() {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const supabaseKey =
    process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!supabaseUrl || !supabaseKey) return null;
  return createClient(supabaseUrl, supabaseKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function GET(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1];
  const authClient = getAuthClient();
  if (!authClient || !token) {
    return Response.json({ error: 'Autenticação necessária' }, { status: 401 });
  }
  const { data, error } = await authClient.auth.getUser(token);
  if (error || !data.user) {
    return Response.json({ error: 'Token inválido' }, { status: 401 });
  }
  return Response.json({ user_id: data.user.id });
}
