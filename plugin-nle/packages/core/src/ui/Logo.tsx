export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg className="lulu-logo" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#e0b15a" />
      <circle cx="16" cy="16" r="4.2" fill="#1a140c" />
      <g fill="none" stroke="#1a140c" strokeWidth="1.7" strokeLinecap="round">
        <path d="M16 5.2v3.1M16 23.7v3.1M5.2 16h3.1M23.7 16h3.1" />
        <path d="M8.4 8.4l2.2 2.2M21.4 21.4l2.2 2.2M23.6 8.4l-2.2 2.2M10.6 21.4l-2.2 2.2" />
      </g>
    </svg>
  );
}
