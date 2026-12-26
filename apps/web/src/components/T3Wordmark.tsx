import type { SVGProps } from "react";
import { T3_WORDMARK_PATH } from "./t3WordmarkPath";

// Fork: release builds set this to the fork's product name; it is "" in upstream-named builds.
// See scripts/lib/product-name.ts.
const FORK_PRODUCT_NAME = import.meta.env.VITE_FORK_PRODUCT_NAME ?? "";

/** The part of the fork's name before "Code", shown where upstream draws its "T3" glyph. */
const FORK_WORDMARK_LEAD = FORK_PRODUCT_NAME.replace(/\s+Code$/, "");

export function T3Wordmark(props: SVGProps<SVGSVGElement>) {
  if (FORK_PRODUCT_NAME) return <ForkMark {...props} />;
  return (
    <svg {...props} viewBox="15.5309 37 94.3941 56.96" xmlns="http://www.w3.org/2000/svg">
      <path d={T3_WORDMARK_PATH} fill="currentColor" />
    </svg>
  );
}

/** Fork: a black hole, its disk crossing in front of the photon ring, which breaks around it. */
function ForkMark(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...props} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
      <g transform="rotate(-14 12 12)" stroke="currentColor">
        <path
          d="M6.51 13.09A5.6 5.6 0 1 1 17.49 13.09M14.69 16.91A5.6 5.6 0 0 1 9.31 16.91"
          strokeWidth="2.4"
        />
        <path d="M1.2 12A10.8 3.3 0 0 0 22.8 12" strokeWidth="1.9" strokeLinecap="round" />
      </g>
    </svg>
  );
}

/**
 * Fork: the lead of the "T3 Code" wordmark. Upstream-named builds draw the "T3" glyph with the SVG
 * props; renamed builds write the fork's lead, such as "Paroxity", styled by `textClassName`.
 */
export function BrandWordmarkLead({
  textClassName,
  ...props
}: SVGProps<SVGSVGElement> & { readonly textClassName?: string }) {
  if (!FORK_WORDMARK_LEAD) return <T3Wordmark {...props} />;
  return (
    <span className={textClassName} aria-hidden={props["aria-hidden"]}>
      {FORK_WORDMARK_LEAD}
    </span>
  );
}
