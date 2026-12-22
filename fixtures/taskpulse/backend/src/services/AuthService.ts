import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { prisma } from "../db/prisma";
import {
  createUserRecord,
  findUserByEmail,
  type PublicUser,
} from "../models/User";

export interface AuthResult {
  token: string;
  user: PublicUser;
}

export class AuthService {
  async register(input: {
    email: string;
    name: string;
    password: string;
    workspaceName: string;
  }): Promise<AuthResult> {
    const existing = await findUserByEmail(input.email);
    if (existing) {
      throw new Error("An account with this email already exists");
    }

    const passwordHash = await bcrypt.hash(input.password, 10);
    const workspace = await prisma.workspace.create({
      data: { name: input.workspaceName },
    });

    const user = await createUserRecord({
      email: input.email,
      name: input.name,
      passwordHash,
      workspaceId: workspace.id,
    });

    const token = this.issueToken(user.id, user.email);
    return {
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        workspaceId: user.workspaceId,
      },
    };
  }

  async login(email: string, password: string): Promise<AuthResult> {
    const user = await findUserByEmail(email);
    if (!user) {
      throw new Error("Invalid email or password");
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      throw new Error("Invalid email or password");
    }

    const token = this.issueToken(user.id, user.email);
    return {
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        workspaceId: user.workspaceId,
      },
    };
  }

  private issueToken(userId: string, email: string): string {
    return jwt.sign({ sub: userId, email }, env.jwtSecret, {
      expiresIn: env.jwtExpiresIn as jwt.SignOptions["expiresIn"],
    });
  }
}

export const authService = new AuthService();
