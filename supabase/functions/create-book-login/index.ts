// This file runs only in Supabase Edge Functions. Keep JWT verification enabled.
type Environment = { get: (name: string) => string | undefined };

export async function createLogin(req: Request, env: Environment, send = fetch) {
  const origin = req.headers.get('origin') || '';
  const headers = {
    'access-control-allow-origin': origin || 'https://darpan750.github.io',
    'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
    'access-control-allow-methods': 'POST, OPTIONS',
    'cache-control': 'no-store', 'vary': 'Origin'
  };
  if (origin && origin !== 'https://darpan750.github.io' && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
    return new Response(null,{ status:403 });
  }
  if (req.method === 'OPTIONS') return new Response(null,{ status:204,headers });
  const fail = (status: number, message: string) => Response.json({ message },{ status,headers });
  if (req.method !== 'POST') return fail(405,'Use POST.');
  const authorization = req.headers.get('authorization') || '';
  if (!/^Bearer \S+$/i.test(authorization)) return fail(401,'Sign in again.');
  const url = env.get('SUPABASE_URL');
  const defaultKey = (name: string) => {
    try { return JSON.parse(env.get(name) || '{}').default; } catch { return undefined; }
  };
  const key = defaultKey('SUPABASE_PUBLISHABLE_KEYS') || env.get('SUPABASE_ANON_KEY');
  const service = defaultKey('SUPABASE_SECRET_KEYS') || env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key || !service) return fail(503,'Login creation is not configured.');
  try {
    const caller = { apikey:key, authorization };
    const auth = await send(url+'/auth/v1/user',{ headers:caller });
    if (!auth.ok) return fail(401,'Sign in again.');
    const user = await auth.json();
    if (!user?.id) return fail(401,'Sign in again.');
    const role = await send(url+'/rest/v1/rpc/my_role',{ method:'POST',headers:{ ...caller,'content-type':'application/json' },body:'{}' });
    if (!role.ok || await role.json() !== 'admin') return fail(403,'Active admin access required.');

    const server: Record<string,string> = { apikey:service,'content-type':'application/json' };
    if (!service.startsWith('sb_secret_')) server.authorization = 'Bearer '+service;
    const input = await req.json().catch(() => null);
    if (input?.check === true) {
      const probe = await send(url+'/auth/v1/admin/users/'+encodeURIComponent(user.id),{ headers:server });
      await probe.body?.cancel();
      if (!probe.ok) return fail(503,'The account service is unavailable.');
      return Response.json({ ready:true },{ headers });
    }
    if (!input || !['staff','viewer'].includes(input.role)) return fail(400,'Choose Staff or Viewer.');
    const login = typeof input.login_id === 'string' ? input.login_id.trim().toLowerCase() : '';
    const name = typeof input.display_name === 'string' ? input.display_name.trim() : '';
    if (!/^[a-z0-9][a-z0-9_-]{2,31}$/.test(login)) return fail(400,'Enter a valid login ID.');
    if (!name || name.length > 120 || /[\u0000-\u001f]/.test(name)) return fail(400,'Enter a display name of up to 120 characters.');
    const password = input.password;
    if (typeof password !== 'string' || password.trim().length < 10 ||
        new TextEncoder().encode(password).length > 72 || password.includes('\0')) {
      return fail(400,'Choose a password of at least 10 characters and up to 72 bytes.');
    }

    // The Auth transaction also creates the membership. No elevated key is
    // used for checking the caller, and no password goes in the member table.
    const result = await send(url+'/auth/v1/admin/users',{
      method:'POST',headers:server,
      body:JSON.stringify({ email:login+'@users.cuttingbook.invalid',password,email_confirm:true,
        app_metadata:{ cutting_member:{ creator:user.id,login_id:login,display_name:name,role:input.role } } })
    });
    if (!result.ok) {
      const problem = await result.json().catch(() => ({}));
      if (['email_exists','user_already_exists'].includes(problem.error_code) || result.status === 409)
        return fail(409,'That login ID already exists. Choose another one.');
      if (problem.error_code === 'weak_password') return fail(400,'Choose a stronger password.');
      if (result.status === 429) return fail(429,'Please wait before creating another login.');
      return fail(502,'Could not create the login. Check Members before retrying.');
    }
    const created = await result.json();
    const member = await send(url+'/rest/v1/members?select=login_id,role,active&user_id=eq.'+encodeURIComponent(created.id),{ headers:caller });
    const row = member.ok && (await member.json())[0];
    if (!row?.active || row.login_id !== login || row.role !== input.role)
      return fail(502,'Login created, but membership could not be verified. Refresh Members before retrying.');
    return Response.json({ login_id:login,role:row.role },{ status:201,headers });
  } catch {
    return fail(503,'Could not confirm creation. Refresh Members before retrying.');
  }
}

if (typeof Deno !== 'undefined') Deno.serve(req => createLogin(req,Deno.env));
