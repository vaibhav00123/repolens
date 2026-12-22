"use client";

import { signOut } from "next-auth/react";

export function AccountMenu({
  name,
  githubLogin,
  image,
}: {
  name: string | null;
  githubLogin: string;
  image: string | null;
}) {
  return (
    <div className="flex items-center gap-2">
      {image ? (
        // The avatar URL comes from the signed-in GitHub profile.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt="" className="h-7 w-7 rounded-full border border-[var(--border-default)]" />
      ) : (
        <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-xs font-semibold">
          {(name ?? githubLogin).slice(0, 1).toUpperCase()}
        </span>
      )}
      <span className="hidden max-w-32 truncate text-xs text-[var(--text-secondary)] sm:inline">
        {githubLogin || name}
      </span>
      <button
        type="button"
        onClick={() => signOut({ redirectTo: "/login" })}
        className="rounded-md border border-[var(--border-default)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
      >
        Sign out
      </button>
    </div>
  );
}
