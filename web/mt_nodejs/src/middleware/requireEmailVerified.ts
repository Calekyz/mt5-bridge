// @ts-nocheck
import { Response, NextFunction } from 'express';
import { query } from '../db';
import { AuthRequest } from '../auth';

// Applied AFTER authMiddleware (so req.user exists).
// Fails OPEN if DB has issues — better to let users keep working than lock out.
export async function requireEmailVerified(
  req: AuthRequest,
  res: Response,
  next: NextFunction
) {
  try {
    const userId = req.user?.id;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const result = await query(
      'SELECT is_email_verified FROM users WHERE id = $1',
      [userId]
    );
    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'User not found' });
    }
    if (result.rows[0].is_email_verified !== true) {
      return res.status(403).json({
        error:
          'Please verify your email address before using this feature. Check your inbox (or request a new link).',
        code: 'EMAIL_NOT_VERIFIED',
      });
    }
    next();
  } catch (err: any) {
    // Fail open — never lock users out due to transient DB issues
    console.error('[requireEmailVerified] fail-open:', err.message);
    next();
  }
}
