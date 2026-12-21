import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env";
import { findUserById, type PublicUser } from "../models/User";

export interface AuthenticatedRequest extends Request {
  user?: PublicUser;
}

interface TokenPayload {
  sub: string;
  email: string;
}

/**
 * Verifies the Bearer JWT token and attaches the user record to the request.
 */
export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    res.status(401).json({ error: "Missing authorization token" });
    return;
  }

  try {
    const token = header.slice("Bearer ".length);
    const decoded = jwt.verify(token, env.jwtSecret) as TokenPayload;
    const user = await findUserById(decoded.sub);
    if (!user) {
      res.status(401).json({ error: "User account no longer exists" });
      return;
    }
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
}
