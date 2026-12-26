import bcrypt from 'bcryptjs';
import jwt, { SignOptions } from 'jsonwebtoken';
import { Prisma, Role } from '@prisma/client';
import { env } from '../../config/env';
import { ConflictError, NotFoundError, UnauthorizedError } from '../../shared/errors';
import { JwtPayload, toPublicRole } from '../../shared/types';
import { AuthRepository } from './auth.repository';
import { LoginInput, SignupInput } from './auth.schemas';
import { AuthResponseDTO, PublicUserDTO } from './auth.types';

export class AuthService {
  constructor(private readonly repository: AuthRepository) {}

  private signToken(user: { id: string; email: string; role: Role }): string {
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      role: user.role,
    };
    const options: SignOptions = {
      expiresIn: env.JWT_EXPIRES_IN as SignOptions['expiresIn'],
    };
    return jwt.sign(payload, env.JWT_SECRET, options);
  }

  private toPublicUser(user: {
    id: string;
    name: string;
    email: string;
    role: Role;
  }): PublicUserDTO {
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: toPublicRole(user.role),
    };
  }

  async signup(input: SignupInput): Promise<AuthResponseDTO> {
    const normalizedEmail = input.email.trim().toLowerCase();

    const existing = await this.repository.findByEmail(normalizedEmail);
    if (existing) {
      throw new ConflictError('An account with this email already exists');
    }

    const passwordHash = await bcrypt.hash(input.password, env.BCRYPT_ROUNDS);

    try {
      // Public signup ALWAYS assigns FAN role regardless of any client input
      const user = await this.repository.createUser({
        name: input.name.trim(),
        email: normalizedEmail,
        passwordHash,
        role: Role.FAN,
      });

      const token = this.signToken(user);
      return {
        token,
        user: this.toPublicUser(user),
      };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictError('An account with this email already exists');
      }
      throw error;
    }
  }

  async login(input: LoginInput): Promise<AuthResponseDTO> {
    const normalizedEmail = input.email.trim().toLowerCase();
    const user = await this.repository.findByEmail(normalizedEmail);

    if (!user) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const passwordValid = await bcrypt.compare(input.password, user.passwordHash);
    if (!passwordValid) {
      throw new UnauthorizedError('Invalid email or password');
    }

    const token = this.signToken(user);
    return {
      token,
      user: this.toPublicUser(user),
    };
  }

  async getCurrentUser(userId: string): Promise<PublicUserDTO> {
    const user = await this.repository.findById(userId);
    if (!user) {
      throw new NotFoundError('User not found');
    }
    return this.toPublicUser(user);
  }
}
