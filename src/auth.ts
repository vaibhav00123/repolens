import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";
import { prisma } from "@/lib/db";

type GitHubProfile = {
  id?: number | string;
  login?: string;
  name?: string | null;
  email?: string | null;
  avatar_url?: string | null;
};

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [GitHub],
  session: {
    strategy: "jwt",
    maxAge: 30 * 24 * 60 * 60,
  },
  callbacks: {
    async jwt({ token, account, profile }) {
      if (account?.provider !== "github" || !profile) return token;

      const github = profile as GitHubProfile;
      const githubId = String(github.id ?? token.sub ?? "");
      const githubLogin = github.login?.trim();

      if (!githubId || !githubLogin) return token;

      const user = await prisma.user.upsert({
        where: { githubId },
        create: {
          githubId,
          githubLogin,
          name: github.name ?? githubLogin,
          email: github.email ?? null,
          image: github.avatar_url ?? null,
        },
        update: {
          githubLogin,
          name: github.name ?? githubLogin,
          email: github.email ?? null,
          image: github.avatar_url ?? null,
        },
        select: { id: true, githubLogin: true },
      });

      token.userId = user.id;
      token.githubLogin = user.githubLogin;

      // Optional, explicit migration for a single trusted initial owner.
      // Set AUTH_INITIAL_OWNER_GITHUB_LOGIN to adopt pre-auth local projects.
      const initialOwnerLogin = process.env.AUTH_INITIAL_OWNER_GITHUB_LOGIN?.trim();
      if (
        initialOwnerLogin &&
        initialOwnerLogin.toLowerCase() === user.githubLogin.toLowerCase()
      ) {
        await prisma.project.updateMany({
          where: { userId: null, sourceType: { not: "DEMO" } },
          data: { userId: user.id },
        });
      }

      return token;
    },
    async session({ session, token }) {
      if (session.user && token.userId) {
        session.user.id = String(token.userId);
        session.user.githubLogin = String(token.githubLogin ?? "");
      }
      return session;
    },
  },
});
