const { parseCookies, verifyToken } = require('../utils/crypto');

const SESSION_COOKIE = 'dasavto_session';

function getAuthenticatedUser(req, db) {
  let token = null;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else {
    const cookies = parseCookies(req.headers.cookie);
    token = cookies[SESSION_COOKIE] || null;
  }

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
  isManagerRestricted,
  getTeamMemberIds,
  canAccessManagerEntity
};
