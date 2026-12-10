/** The ant mark — Alice's models wear the ant, not a processor chip.
 *  Top-view ant: head, thorax, abdomen, six legs, antennae. currentColor
 *  throughout, so it takes the same muted/accent tones as any lucide icon. */
export function AntIcon({ className, ...props }: React.SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden {...props}>
      <g stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
        <path d="M10.5 10.8 6.9 6.9" />
        <path d="M12.2 10.4 10.7 5.9" />
        <path d="M13.9 10.8 16.3 6.9" />
        <path d="M10.5 13.2 6.9 17.1" />
        <path d="M12.2 13.6 10.7 18.1" />
        <path d="M13.9 13.2 16.3 17.1" />
        <path d="M5.6 11 Q3.3 8.7 2.3 8.5" />
        <path d="M5.6 13 Q3.3 15.3 2.3 15.5" />
      </g>
      <g fill="currentColor">
        <circle cx="6.9" cy="12" r="2.1" />
        <ellipse cx="11.7" cy="12" rx="2.5" ry="1.7" />
        <ellipse cx="17.7" cy="12" rx="3.3" ry="2.5" />
      </g>
    </svg>
  );
}
