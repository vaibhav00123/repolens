import { findUser } from '../models/userModel';
export interface Session { token: string; userId: string }
export async function authenticateUser(email: string, password: string): Promise<Session | null> {
  const user = await findUser(email);
  if (!user) return null;
  return { token: 'signed', userId: user.id };
}
export const refreshSession = async (token: string): Promise<boolean> => {
  const inner = () => token.length > 0;
  return inner();
};
export class AuthService {
  private attempts = 0;
  constructor(private readonly realm: string) {}
  async login(email: string) { this.attempts++; return authenticateUser(email, 'x'); }
  static describe() { return 'auth'; }
}
