import { useState } from 'react';
import { Banner } from '../../shared/ui/Banner';
import { Fold } from '../../shared/ui/Fold';

/**
 * An error that opens and closes gently, so nothing under it jumps. While it closes it still shows its last text.
 * The space before it goes with it: that is the negative margin.
 */
export function ErrorFold({ text, id, banner }: { text: string | null; id?: string; banner?: boolean }) {
  const [last, setLast] = useState(text);
  if (text && text !== last) setLast(text);
  return (
    <Fold open={!!text} className={banner ? '-mt-4' : '-mt-1.5'}>
      <div aria-hidden={!text} className={banner ? 'pt-4' : 'pt-1.5'}>
        {last &&
          (banner ? (
            <Banner tone="error">{last}</Banner>
          ) : (
            <p id={id} role="alert" className="text-body-sm text-error">
              {last}
            </p>
          ))}
      </div>
    </Fold>
  );
}
