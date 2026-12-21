import jwt from 'jsonwebtoken';

// The token is the ONLY source of brandId/adminId for every request.
export function signToken(secret, admin) {
  return jwt.sign(
    { adminId: admin.id, brandId: admin.brand_id, email: admin.email, name: admin.name },
    secret,
    { expiresIn: '8h' }
  );
}

export function requireAuth(secret) {
  return (req, res, next) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: 'Authentication required' });
    try {
      const { adminId, brandId, email, name } = jwt.verify(token, secret);
      req.auth = { adminId, brandId, email, name };
      next();
    } catch {
      res.status(401).json({ error: 'Invalid or expired token' });
    }
  };
}
