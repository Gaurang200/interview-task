import jwt, { type SignOptions } from 'jsonwebtoken';
import { env } from '../config/env';
import { AppError } from './AppError';

export interface TokenPayload {
  sub: string;
}

export const signAccessToken = (userId: string): string =>
  jwt.sign({}, env.JWT_SECRET, {
    subject: userId,
    expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
    algorithm: 'HS256',
  });

export const verifyAccessToken = (token: string): TokenPayload => {
  try {
    const decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
    if (typeof decoded === 'string' || !decoded.sub) throw new Error('bad payload');
    return { sub: decoded.sub };
  } catch (err) {
    const expired = err instanceof jwt.TokenExpiredError;
    throw new AppError(expired ? 'Token expired' : 'Invalid token', 401);
  }
};
