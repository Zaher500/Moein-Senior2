import { useTranslation } from 'react-i18next';
import { Icon } from '../../shared/ui/Icon';
import { NameText } from '../../shared/ui/NameText';
import type { FileRef } from './fileRefs';
import { isolate } from './text';

/** A file the answer cites: a quiet label in the text. Nothing opens, so it does not look like the lecture numbers. */
export function FileReference({ name, pages }: FileRef) {
  const { t, i18n } = useTranslation();
  const label = name.replace(/\.[^.]+$/, '');
  const list = pages.map(([from, to]) => (to ? t('assistant.fileRef.range', { from, to }) : from)).join(t('assistant.fileRef.comma'));
  const many = pages.flat().length > 1;
  return (
    <span dir={i18n.dir()} className="file-ref">
      <span className="sr-only">
        {t(!list ? 'assistant.fileRef.label' : many ? 'assistant.fileRef.labelPages' : 'assistant.fileRef.labelPage', { name: isolate(label), list })}
      </span>
      <Icon name={/\.pdf$/i.test(name) ? 'pictureAsPdf' : 'image'} size={14} />
      <span aria-hidden="true" className="flex min-w-0">
        <NameText className="min-w-0">{label}</NameText>
        {list && <span className="shrink-0">&nbsp;· {t(many ? 'assistant.fileRef.pages' : 'assistant.fileRef.page', { list })}</span>}
      </span>
    </span>
  );
}
