const jwt    = require('jsonwebtoken');
const prisma = require('../lib/prisma');

// ── Authenticate JWT ──────────────────────────────────────────────────────────
exports.authenticate = async (req, res, next) => {
  try {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer '))
      return res.status(401).json({ success: false, error: { code: 'AUTH_001', message: 'No token provided.' } });

    const token   = header.split(' ')[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    req.user = decoded;
  } catch {
    return res.status(401).json({ success: false, error: { code: 'AUTH_002', message: 'Token invalid or expired.' } });
  }
  return hubOnlyGate(req, res, next);
};

// A login with permissions.hubOnly may look at the Finance Hub and do nothing else. It is read
// from the database on every request, so switching it on or off works on tokens already given out.
const HUB_VIEW = [/^\/finance-hub\/[\w/-]+$/, /^\/companies\/[\w-]+\/finance-hub\/[\w/-]+$/, /^\/auth\/me$/];
async function hubOnlyGate(req, res, next) {
  try {
    if (req.user.role === 'SUPER_ADMIN') return next();
    const u = await prisma.user.findUnique({ where: { userId: req.user.userId }, select: { permissions: true } });
    if (u?.permissions?.hubOnly !== true) return next();
    if (req.method !== 'GET' || !HUB_VIEW.some((x) => x.test(req.path)))
      return res.status(403).json({ success: false, error: { code: 'AUTH_006', message: 'This login can only view the Finance Hub.' } });
    // Only the reads above get through, so they are answered as they are for an admin
    req.user = { ...req.user, role: 'ADMIN', hubOnly: true };
    return next();
  } catch {
    return res.status(500).json({ success: false, error: { code: 'SERVER_001', message: 'Authentication error.' } });
  }
}

// ── Require Role ──────────────────────────────────────────────────────────────
exports.requireRole = (roles) => (req, res, next) => {
  if (!roles.includes(req.user?.role))
    return res.status(403).json({ success: false, error: { code: 'AUTH_003', message: 'Insufficient permissions.' } });
  next();
};

// ── Company Ownership Guard ───────────────────────────────────────────────────
// Ensures the authenticated user belongs to the companyId in the URL param.
// SUPER_ADMIN bypasses this check (they manage all companies).
// Regular users pass if their primary companyId matches OR they have a UserCompany entry.
exports.requireCompanyAccess = async (req, res, next) => {
  try {
    const { companyId } = req.params;
    if (!companyId)                       return next();
    if (req.user?.role === 'SUPER_ADMIN') return next();
    if (req.user?.hubOnly) {
      if (await prisma.finSettings.count({ where: { companyId, OR: [{ inHub: true }, { startDate: { not: null } }] } })) return next();
      return res.status(403).json({ success: false, error: { code: 'AUTH_005', message: 'Access denied to this company.' } });
    }
    if (req.user?.companyId === companyId) return next();
    // Check multi-company membership
    const membership = await prisma.userCompany.findUnique({
      where: { userId_companyId: { userId: req.user.userId, companyId } }
    });
    if (!membership)
      return res.status(403).json({ success: false, error: { code: 'AUTH_005', message: 'Access denied to this company.' } });
    next();
  } catch {
    return res.status(500).json({ success: false, error: { code: 'SERVER_001', message: 'Authentication error.' } });
  }
};

// ── API Key Auth ──────────────────────────────────────────────────────────────
exports.apiKeyAuth = async (req, res, next) => {
  try {
    const key = req.headers['x-api-key'];
    if (!key)
      return res.status(401).json({ success: false, error: { code: 'AUTH_004', message: 'API key required.' } });

    // Prevent excessively long keys (security: avoid ReDoS / DB abuse)
    if (typeof key !== 'string' || key.length > 128)
      return res.status(401).json({ success: false, error: { code: 'AUTH_004', message: 'Invalid API key.' } });

    const company = await prisma.company.findFirst({ where: { apiKey: key, status: 'ACTIVE' } });
    if (!company)
      return res.status(401).json({ success: false, error: { code: 'AUTH_004', message: 'Invalid API key.' } });

    req.company   = company;
    req.companyId = company.companyId;
    next();
  } catch {
    return res.status(500).json({ success: false, error: { code: 'SERVER_001', message: 'Authentication error.' } });
  }
};
