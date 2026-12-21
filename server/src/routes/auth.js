import { Router } from 'express';
import { verifyPassword } from '../password.js';
import { signToken, requireAuth } from '../middleware/auth.js';

export function authRoutes({ db, config }) {
  const router = Router();

  router.post('/login', (req, res) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({ error: 'email and password are required' });
    }
    const admin = db.prepare('SELECT * FROM admins WHERE email = ?').get(email);
    // Same error for unknown email and wrong password.
    if (!admin || !verifyPassword(password, admin.password_hash)) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    const brand = db.prepare('SELECT id, name FROM brands WHERE id = ?').get(admin.brand_id);
    res.json({ token: signToken(config.jwtSecret, admin), admin: { name: admin.name, email: admin.email }, brand });
  });

  router.get('/me', requireAuth(config.jwtSecret), (req, res) => {
    const brand = db.prepare('SELECT id, name FROM brands WHERE id = ?').get(req.auth.brandId);
    res.json({ admin: { name: req.auth.name, email: req.auth.email }, brand });
  });

  return router;
}
