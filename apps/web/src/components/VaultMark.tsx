import type { SVGProps } from "react";
export function VaultMark(props: SVGProps<SVGSVGElement>) {
  return <svg viewBox="0 0 48 48" fill="none" aria-hidden="true" {...props}>
    <rect x="3" y="3" width="42" height="42" rx="13" fill="currentColor" opacity=".12" />
    <path d="M24 8 37 14v10c0 8-5 13-13 17C16 37 11 32 11 24V14L24 8Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/>
    <rect x="18" y="22" width="12" height="10" rx="3" stroke="currentColor" strokeWidth="2"/>
    <path d="M20.5 22v-3a3.5 3.5 0 0 1 7 0v3m-3.5 4v2" stroke="currentColor" strokeWidth="2" strokeLinecap="round"/>
  </svg>;
}
