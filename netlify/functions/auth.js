// Proxies every browser→Supabase-Auth call through our own domain. Some mobile
// carriers block the supabase.co domain outright (confirmed via a 4G-only outage),
// so the browser must never call it directly — login, signup, password reset, and
// session refresh all happen server-side here instead.
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);

const HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Org-Id',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const ok  = (body) => ({ statusCode: 200, headers: HEADERS, body: JSON.stringify(body) });
const err = (code, msg) => ({ statusCode: code, headers: HEADERS, body: JSON.stringify({ error: msg }) });

function sessionPayload(session) {
  return {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at,
    user: { id: session.user.id, email: session.user.email },
  };
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers: HEADERS, body: '' };
  if (event.httpMethod !== 'POST') return err(405, 'Method Not Allowed');

  const action = (event.queryStringParameters || {}).action;
  const body = JSON.parse(event.body || '{}');

  try {
    // ── login ────────────────────────────────────────────────
    if (action === 'login') {
      let { email, password } = body;
      if (!email?.trim() || !password) return err(400, 'Email and password required');
      email = email.trim();
      if (!email.includes('@')) email = `${email}@routebook.internal`;
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) return err(401, error.message);
      return ok(sessionPayload(data.session));
    }

    // ── refresh (called when the access token is near/past expiry) ──
    if (action === 'refresh') {
      const { refreshToken } = body;
      if (!refreshToken) return err(400, 'refreshToken required');
      const { data, error } = await supabase.auth.refreshSession({ refresh_token: refreshToken });
      if (error || !data.session) return err(401, error?.message || 'Could not refresh session');
      return ok(sessionPayload(data.session));
    }

    // ── signup (new business owner, step 1 of /signup) ───────
    if (action === 'signup') {
      const { email, password } = body;
      if (!email?.trim() || !password || password.length < 6) return err(400, 'Valid email and password (6+ chars) required');
      const { data, error } = await supabase.auth.signUp({ email: email.trim(), password });
      if (error) return err(400, error.message);
      if (!data.session) return err(400, 'Please disable "Confirm email" in Supabase → Authentication → Providers → Email, then try again.');
      return ok(sessionPayload(data.session));
    }

    // ── request-reset (forgot-password email) ────────────────
    if (action === 'request-reset') {
      const { email, redirectTo } = body;
      if (!email?.trim()) return err(400, 'Email required');
      const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo });
      if (error) return err(400, error.message);
      return ok({ ok: true });
    }

    // ── set-password (recovery link OR invite link → choose a password) ──
    // Both link types hand the browser a short-lived access_token in the URL hash;
    // we verify it server-side, set the new password via the admin API, then sign
    // the user in fresh so the client gets a normal, usable session back.
    if (action === 'set-password') {
      const { accessToken, newPassword } = body;
      if (!accessToken || !newPassword || newPassword.length < 6) return err(400, 'accessToken and a password (6+ chars) required');
      const { data: { user }, error: getErr } = await supabase.auth.getUser(accessToken);
      if (getErr || !user) return err(401, 'That link has expired — request a new one.');
      const { error: updErr } = await supabase.auth.admin.updateUserById(user.id, { password: newPassword });
      if (updErr) return err(400, updErr.message);
      const { data, error } = await supabase.auth.signInWithPassword({ email: user.email, password: newPassword });
      if (error) return err(500, error.message);
      return ok(sessionPayload(data.session));
    }

    // ── update-password (self-service, already logged in — Settings page) ──
    if (action === 'update-password') {
      const auth = event.headers.authorization || event.headers.Authorization || '';
      if (!auth.startsWith('Bearer ')) return err(401, 'Unauthorized');
      const { data: { user }, error: getErr } = await supabase.auth.getUser(auth.slice(7));
      if (getErr || !user) return err(401, 'Unauthorized');
      const { newPassword } = body;
      if (!newPassword || newPassword.length < 6) return err(400, 'Password must be at least 6 characters');
      const { error } = await supabase.auth.admin.updateUserById(user.id, { password: newPassword });
      if (error) return err(400, error.message);
      return ok({ ok: true });
    }

    return err(404, 'Unknown action');
  } catch (e) {
    console.error('auth fn error:', e);
    return err(500, e.message);
  }
};
