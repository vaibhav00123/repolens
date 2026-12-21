export interface User { id: string; email: string }
export async function findUser(email: string): Promise<User | null> {
  return email ? { id: '1', email } : null;
}
