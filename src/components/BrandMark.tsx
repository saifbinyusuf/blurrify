interface BrandMarkProps {
  className?: string;
}

export function BrandMark({ className = 'size-8' }: BrandMarkProps) {
  return (
    <svg
      viewBox="0 0 64 64"
      className={className}
      aria-hidden="true"
      fill="none"
    >
      <rect x="2" y="2" width="60" height="60" rx="16" fill="#0f172a" stroke="#1e293b" strokeWidth="2" />
      <path
        d="M32 11L49 17.5V30.5C49 41.5 41.8 50.2 32 53C22.2 50.2 15 41.5 15 30.5V17.5L32 11Z"
        fill="#111c2e"
        stroke="#2dd4bf"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      <rect x="21.5" y="23.5" width="21" height="4" rx="2" fill="#99f6e4" />
      <rect x="19.5" y="30" width="25" height="4" rx="2" fill="#5eead4" opacity="0.88" />
      <rect x="23" y="36.5" width="18" height="4" rx="2" fill="#5eead4" opacity="0.72" />
    </svg>
  );
}
