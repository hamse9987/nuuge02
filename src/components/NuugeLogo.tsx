import React from 'react';

interface NuugeLogoProps {
  size?: number;
  className?: string;
}

export const NuugeLogo: React.FC<NuugeLogoProps> = ({ size = 36, className = '' }) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect
        width="64"
        height="64"
        rx="16"
        className="fill-[var(--accent-primary)]"
      />
      <path
        d="M17.5 47V17H24.2L39.8 37.8V17H46.5V47H39.8L24.2 26.2V47H17.5Z"
        fill="#FFFFFF"
      />
      <path
        d="M27.5 17L42.5 37"
        stroke="#93C5FD"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
};
