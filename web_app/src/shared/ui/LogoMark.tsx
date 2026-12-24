import { useId } from 'react';

/**
 * The Moein mark (hands, book, arrow) in the current text colour. Decorative: the name is written
 * beside it. The mask ids are per instance: the sidebar and the drawer can both be in the page, and
 * a mask inside a hidden (display: none) copy must not be the one the visible copy uses.
 */
export function LogoMark({ className }: { className?: string }) {
  const id = useId();
  const bookMask = `${id}book`;
  const handMask = `${id}hand`;
  return (
    <svg viewBox="125 130 870 940" fill="none" focusable="false" aria-hidden="true" className={className}>
      <mask id={bookMask} maskUnits="userSpaceOnUse" x="100" y="100" width="920" height="960">
      <rect x="100" y="100" width="920" height="960" fill="#fff"/>
      <path d="M382 588C468 520 520 440 520 332L444 322L640 160L712 392L640 352C602 468 500 560 382 588Z" fill="#000" stroke="#000" strokeWidth="60" strokeLinejoin="miter" strokeMiterlimit="2.2"/>
      </mask>
      <mask id={handMask} maskUnits="userSpaceOnUse" x="100" y="100" width="920" height="960">
      <rect x="100" y="100" width="920" height="960" fill="#fff"/>
      <path d="M262 716L352 806" stroke="#000" strokeWidth="20" strokeLinecap="round"/>
      </mask>
      <g fill="currentColor">
      <g mask={`url(#${bookMask})`}>
      <path d="M292 404C292 392 302 384 314 386C400 398 480 426 536 470V742C470 700 390 672 310 660C298 658 292 652 292 642Z"/>
      <path d="M292 404C292 392 302 384 314 386C400 398 480 426 536 470V742C470 700 390 672 310 660C298 658 292 652 292 642Z" transform="translate(1120 0) scale(-1 1)"/>
      </g>
      <path d="M382 588C468 520 520 440 520 332L444 322L640 160L712 392L640 352C602 468 500 560 382 588Z" />
      <g transform="translate(-6 34)">
      <path d="M168 590C166 546 220 540 230 584L254 694C268 664 304 660 334 682L446 752C506 792 534 850 534 924L526 1022L408 1000C424 936 404 906 352 880L262 832C250 824 244 816 238 802L196 706Z" mask={`url(#${handMask})`}/>
      </g>
      <g transform="translate(6 34) translate(1120 0) scale(-1 1)">
      <path d="M168 590C166 546 220 540 230 584L254 694C268 664 304 660 334 682L446 752C506 792 534 850 534 924L526 1022L408 1000C424 936 404 906 352 880L262 832C250 824 244 816 238 802L196 706Z" mask={`url(#${handMask})`}/>
      </g>
      </g>
    </svg>
  );
}
