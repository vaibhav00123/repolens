import { auth, signIn } from "@/auth";
import { redirect } from "next/navigation";
import { BrandLogo } from "@/components/BrandLogo";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const session = await auth();
  if (session?.user?.id) redirect("/");

  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] px-4 text-[var(--text-primary)]">
      <div className="w-full max-w-md rounded-2xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-8 text-center shadow-xl">
        <BrandLogo className="mx-auto h-10 w-10" />
        <h1 className="mt-5 text-2xl font-bold tracking-tight">Sign in to RepoLens</h1>
        <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
          Use your GitHub account to securely access your own repositories and analysis projects.
        </p>
        <form
          className="mt-7"
          action={async () => {
            "use server";
            await signIn("github", { redirectTo: "/" });
          }}
        >
          <button
            type="submit"
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-700"
          >
            Continue with GitHub
          </button>
        </form>
        <p className="mt-5 text-xs text-[var(--text-muted)]">
          RepoLens never asks for your GitHub password.
        </p>
      </div>
    </main>
  );
}
