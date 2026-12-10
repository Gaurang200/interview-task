import bcrypt from 'bcryptjs';
import { env } from '../config/env';
import { User, type UserDocument } from '../models';
import type { LoginInput, RegisterInput } from '../validators/auth.validator';
import { AppError } from '../utils/AppError';
import { signAccessToken } from '../utils/jwt';

export interface AuthResult {
  user: UserDocument;
  accessToken: string;
}

// Used to equalise timing when the email doesn't exist (avoids user enumeration).
const DUMMY_HASH = bcrypt.hashSync('dummy-password', env.BCRYPT_SALT_ROUNDS);

export const authService = {
  async register(input: RegisterInput): Promise<AuthResult> {
    if (await User.exists({ email: input.email })) {
      throw new AppError('Email already registered', 409);
    }
    const password = await bcrypt.hash(input.password, env.BCRYPT_SALT_ROUNDS);
    try {
      const user = await User.create({ ...input, password });
      return { user, accessToken: signAccessToken(user.id) };
    } catch (err) {
      // Race condition: unique index caught a concurrent duplicate.
      if (typeof err === 'object' && err !== null && (err as { code?: number }).code === 11000) {
        throw new AppError('Email already registered', 409);
      }
      throw err;
    }
  },

  async login({ email, password }: LoginInput): Promise<AuthResult> {
    const user = await User.findOne({ email }).select('+password');
    const valid = await bcrypt.compare(password, user?.password ?? DUMMY_HASH);
    if (!user || !valid) throw new AppError('Invalid email or password', 401);
    return { user, accessToken: signAccessToken(user.id) };
  },

  async getById(id: string): Promise<UserDocument> {
    const user = await User.findById(id);
    if (!user) throw new AppError('User no longer exists', 401);
    return user;
  },
};
