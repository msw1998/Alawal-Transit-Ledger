const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_KEY
);

const HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Org-Id',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
};

async function getAuthContext(event) {
  const auth = event.headers.authorization || event.headers.Authorization || '';
  if (!auth.startsWith('Bearer ')) return null;
  const { data: { user }, error } = await supabase.auth.getUser(auth.slice(7));
  if (error || !user) return null;
  const requestedOrgId = event.headers['x-org-id'];
  let query = supabase.from('org_members').select('org_id, role, allowed_vehicles').eq('user_id', user.id);
  if (requestedOrgId) query = query.eq('org_id', requestedOrgId);
  const { data: members } = await query.order('created_at', { ascending: true }).limit(1);
  const member = members?.[0] || null;
  if (!member) return null;
  return { userId: user.id, orgId: member.org_id, role: member.role, allowedVehicles: member.allowed_vehicles || [] };
}

// The calendar month immediately before `dateStr` (YYYY-MM-DD).
// Returns [start, end) as DATE strings plus a 'YYYY-MM' label.
function prevMonthRange(dateStr) {
  const [y, m] = dateStr.split('-').map(Number); // m is 1-indexed
  const start = new Date(Date.UTC(y, m - 2, 1));
  const end   = new Date(Date.UTC(y, m - 1, 1));
  const iso = d => d.toISOString().slice(0, 10);
  return {
    start: iso(start),
    end: iso(end),
    label: `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}`,
  };
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers: HEADERS, body: '' };

  const ctx = await getAuthContext(event);
  if (!ctx) return { statusCode: 401, headers: HEADERS, body: JSON.stringify({ error: 'Unauthorized' }) };

  try {
    if (event.httpMethod === 'GET') {
      const { data, error } = await supabase
        .from('shared_expenses')
        .select('*')
        .eq('org_id', ctx.orgId)
        .order('date', { ascending: false });
      if (error) throw error;

      let rows = data;
      if (ctx.role === 'investor') {
        // Investors only ever see the slice of each expense allocated to their own vehicles.
        const allowed = new Set(ctx.allowedVehicles);
        rows = rows
          .map(r => ({ ...r, allocations: (r.allocations || []).filter(a => allowed.has(a.vehicleId)) }))
          .filter(r => r.allocations.length > 0);
      }
      return { statusCode: 200, headers: HEADERS, body: JSON.stringify(rows) };
    }

    if (event.httpMethod === 'POST') {
      if (ctx.role === 'investor') {
        return { statusCode: 403, headers: HEADERS, body: JSON.stringify({ error: 'Investors cannot add expenses' }) };
      }
      const { date, description, vendor, amount } = JSON.parse(event.body || '{}');
      const amt = +amount;
      if (!date || !description?.trim() || !(amt > 0)) {
        return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Date, description, and a positive amount are required' }) };
      }

      const { data: vehicles, error: vErr } = await supabase
        .from('vehicles')
        .select('id, plate, name')
        .eq('org_id', ctx.orgId)
        .eq('active', true);
      if (vErr) throw vErr;
      if (!vehicles?.length) {
        return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'No active vehicles to split this expense across' }) };
      }

      const { start, end, label } = prevMonthRange(date);
      const { data: entries, error: eErr } = await supabase
        .from('entries')
        .select('data')
        .eq('org_id', ctx.orgId)
        .gte('date', start)
        .lt('date', end);
      if (eErr) throw eErr;

      const revenueByPlate = {};
      (entries || []).forEach(row => {
        const d = row.data;
        if (!d?.vehicle) return;
        const revenue = (d.trips || []).reduce((s, t) => s + (+t.income || 0), 0);
        revenueByPlate[d.vehicle] = (revenueByPlate[d.vehicle] || 0) + revenue;
      });

      const vehicleRevenues = vehicles.map(v => ({ ...v, revenue: revenueByPlate[v.plate] || 0 }));
      const totalRevenue = vehicleRevenues.reduce((s, v) => s + v.revenue, 0);

      const allocations = vehicleRevenues.map(v => ({
        vehicleId: v.id,
        plate: v.plate,
        name: v.name || '',
        revenue: v.revenue,
        pct: totalRevenue > 0 ? v.revenue / totalRevenue : 1 / vehicleRevenues.length,
      }));

      // Round each share, then push any rounding remainder onto the largest share
      // so the allocated amounts always sum to exactly `amt`.
      let runningTotal = 0;
      allocations.forEach(a => { a.amount = Math.round(amt * a.pct); runningTotal += a.amount; });
      const remainder = Math.round(amt) - runningTotal;
      if (remainder !== 0 && allocations.length) {
        const biggest = allocations.reduce((max, a) => (a.pct > max.pct ? a : max), allocations[0]);
        biggest.amount += remainder;
      }

      const { data: inserted, error: iErr } = await supabase
        .from('shared_expenses')
        .insert({
          org_id: ctx.orgId,
          date,
          description: description.trim(),
          vendor: (vendor || '').trim(),
          amount: amt,
          revenue_month: label,
          allocations,
          created_by: ctx.userId,
        })
        .select()
        .single();
      if (iErr) throw iErr;
      return { statusCode: 200, headers: HEADERS, body: JSON.stringify(inserted) };
    }

    if (event.httpMethod === 'DELETE') {
      if (ctx.role !== 'admin') {
        return { statusCode: 403, headers: HEADERS, body: JSON.stringify({ error: 'Admins only' }) };
      }
      const id = event.queryStringParameters?.id;
      if (!id) return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'id required' }) };
      const { error } = await supabase.from('shared_expenses').delete().eq('id', id).eq('org_id', ctx.orgId);
      if (error) throw error;
      return { statusCode: 200, headers: HEADERS, body: JSON.stringify({ ok: true }) };
    }

    return { statusCode: 405, headers: HEADERS, body: 'Method Not Allowed' };
  } catch (err) {
    console.error('shared-expenses fn error:', err);
    return { statusCode: 500, headers: HEADERS, body: JSON.stringify({ error: err.message }) };
  }
};
