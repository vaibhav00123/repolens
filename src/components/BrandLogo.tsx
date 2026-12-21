export function BrandLogo({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect width="28" height="28" rx="7" className="fill-blue-600" />
      <circle cx="11.5" cy="12" r="4.5" stroke="white" strokeWidth="2" />
      <path d="M15 15.5L19.5 20" stroke="white" strokeWidth="2" strokeLinecap="round" />
      <circle cx="20.5" cy="8.5" r="2" fill="#93C5FD" />
      <path d="M15.8 10.6L18.8 9.2" stroke="#93C5FD" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
