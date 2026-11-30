import type { SVGProps } from "react";

// Toolbar / context-menu icons for diagram primitives that have no matching
// lucide glyph. They mirror the node drawn on the canvas so the button a user
// clicks looks like the thing it creates (lucide-compatible: 24x24, stroke 2).
type IconProps = SVGProps<SVGSVGElement> & { size?: number | string };

function IconFrame({ size = 24, children, ...props }: IconProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

/** Horizontal cylinder (pipe) — same silhouette as the Queue node. */
export function QueueIcon(props: IconProps) {
  return (
    <IconFrame {...props}>
      <path d="M5 7h14a3 5 0 0 1 0 10H5" />
      <ellipse cx="5" cy="12" rx="3" ry="5" />
    </IconFrame>
  );
}

/** Database cylinder with a small vector-graph badge — same as the Index node. */
export function IndexIcon(props: IconProps) {
  return (
    <IconFrame {...props}>
      <ellipse cx="10" cy="7" rx="7" ry="3" />
      <path d="M3 7v11a7 3 0 0 0 14 0V7" />
      <circle cx="18.5" cy="3.5" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="21.5" cy="7" r="1.5" fill="currentColor" stroke="none" />
      <path d="M18.5 3.5 21.5 7" strokeWidth={1.5} />
    </IconFrame>
  );
}
