const ARROW = 'M382 588C468 520 520 440 520 332L444 322L640 160L712 392L640 352C602 468 500 560 382 588Z';
// The pages stop at an even distance from the arrow. That edge is traced (within 0.4 of the mark's 870
// units): cutting it with a mask gave every part a layer of its own, and while a long conversation
// scrolled, the tile was there some frames before the drawing.
const PAGES =
  'M820.2 388.8 813.4 386.1 805.4 386.1 773.7 391.3 742.6 398.1 711.9 406.6 697.4 418.3 689.2 414.1 669.4 421.6 648.4 430.8 632.6 438.9 625.1 450.9 610.8 471.1 596.8 488.4 584.1 502.6 584.1 741.8 621.7 720.2 649.6 706.7 678.8 694.4 708.3 683.9 746.1 672.9 779.7 665.2 814.6 658.9 821.4 655.7 825.4 651.6 827.2 647.8 827.9 643.9 827.9 402.6 827.2 398.3 825.7 394.8 822.9 391.1Z' +
  'M299.8 388.8 297.1 391.1 294.3 394.8 292.8 398.3 292.1 402.6 292.1 643.9 292.8 647.8 294.6 651.6 298.6 655.7 305.4 658.9 340.3 665.2 373.9 672.9 411.7 683.9 441.2 694.4 458.4 701.4 482.8 712.4 509.9 726.4 535.9 741.8 535.9 546.6 506.3 567.3 492.8 575.6 469.6 588.1 447.8 598.1 431.2 604.6 411.9 611.1 389.3 617.2 388.2 615.9 363.4 564.8 383.6 547.7 400.3 532.2 417.7 514.2 431.7 497.7 445.4 479.1 456.9 460.6 466.4 442.1 471.2 430.7 450.6 421.6 428.1 413.1 405.8 405.8 377.4 398.1 346.3 391.3 314.6 386.1 306.6 386.1Z';
// The left hand, with the line in its palm as a hole; the right one is its mirror image.
const HAND = 'M168 590C166 546 220 540 230 584L254 694C268 664 304 660 334 682L446 752C506 792 534 850 534 924L526 1022L408 1000C424 936 404 906 352 880L262 832C250 824 244 816 238 802L196 706ZM254.9 723.1L344.9 813.1A10 10 0 0 0 359.1 798.9L269.1 708.9A10 10 0 0 0 254.9 723.1Z';

/**
 * The Moein mark (hands, book, arrow) in the current text colour. Decorative: the name is written
 * beside it. Plain shapes only, no mask, clip or filter, so it is painted together with what is behind it.
 */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="125 130 870 940" fill="currentColor" fillRule="evenodd" focusable="false" aria-hidden="true" className={className}>
      <path d={PAGES} />
      <path d={ARROW} />
      <path d={HAND} transform="translate(-6 34)" />
      <path d={HAND} transform="translate(1126 34) scale(-1 1)" />
    </svg>
  );
}
