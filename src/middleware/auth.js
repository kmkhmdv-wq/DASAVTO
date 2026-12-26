const { parseCookies, verifyToken } = require('../utils/crypto');
const { getSupabaseConfig, sbSelect } = require('../services/supabase');

const SESSION_COOKIE = 'dasavto_session';

function extractToken(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[SESSION_COOKIE] || null;
}

function getAuthenticatedUser(req, db) {
  const token = extractToken(req);
  if (!token) return null;
  const payload = verifyToken(token);
  if (!payload || !payload.userId) return null;

  const user = db.prepare(`
    SELECT id, uuid, name, email, phone, position, department, supervisor_id, role, is_active, can_view_unassigned, can_merge_duplicates, can_export, created_at
    FROM employees
    WHERE id = ?
  `).get(payload.userId);

  if (!user || !user.is_active) return null;
  return user;
}

async function resolveAuthenticatedUser(req, db) {
  const localUser = getAuthenticatedUser(req, db);
  if (localUser) return localUser;

  const token = extractToken(req);
  if (!token || !getSupabaseConfig()) return null;
  const payload = verifyToken(token);
  if (!payload || !payload.userId) return null;

  try {
    const rows = await sbSelect(
      'employees',
      `select=id,uuid,name,email,phone,position,department,supervisor_id,role,password_hash,is_active,can_view_unassigned,can_merge_duplicates,can_export,created_at&id=eq.${Number(payload.userId)}&limit=1`
    );
    const emp = rows[0];
    if (!emp || !emp.is_active) return null;

    // Cache into local SQLite for the lifetime of this serverless instance
    db.prepare(`
      INSERT OR REPLACE INTO employees (id, uuid, name, email, phone, position, department, supervisor_id, role, password_hash, is_active, can_view_unassigned, can_merge_duplicates, can_export, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      emp.id, emp.uuid, emp.name, emp.email, emp.phone || '', emp.position || '', emp.department || '',
      emp.supervisor_id || null, emp.role, emp.password_hash, emp.is_active ? 1 : 0,
      emp.can_view_unassigned ? 1 : 0, emp.can_merge_duplicates ? 1 : 0, emp.can_export ? 1 : 0,
      emp.created_at
    );

    const { password_hash, ...safeUser } = emp;
    return {
      ...safeUser,
      is_active: safeUser.is_active ? 1 : 0,
      can_view_unassigned: safeUser.can_view_unassigned ? 1 : 0,
      can_merge_duplicates: safeUser.can_merge_duplicates ? 1 : 0,
      can_export: safeUser.can_export ? 1 : 0
    };
  } catch {
    return null;
  }
}

function isManagerRestricted(user) {
  return user.role === 'manager' || user.role === 'employee';
}

function getTeamMemberIds(db, user) {
  if (user.role === 'admin') return null; // unrestricted
  if (user.role === 'head') {
    const reports = db.prepare('SELECT id FROM employees WHERE supervisor_id = ?').all(user.id).map((r) => r.id);
    return [user.id, ...reports];
  }
  return [user.id];
}

function canAccessManagerEntity(user, assignedManagerId, allowUnassigned = false) {
  if (user.role === 'admin' || user.role === 'head') return true;
  if (assignedManagerId === user.id) return true;
  if (allowUnassigned && assignedManagerId == null && user.can_view_unassigned === 1) return true;
  return false;
}

module.exports = {
  SESSION_COOKIE,
  getAuthenticatedUser,
  resolveAuthenticatedUser,
  isManagerRestricted,
  getTeamMemberIds,
  canAccessManagerEntity
};
