import { useEffect, useEffectEvent, useState } from 'react';

const hasFiles = (event: DragEvent) => !!event.dataTransfer?.types.includes('Files');

/**
 * Files dropped anywhere on the page, and images pasted anywhere. While this is on, a file dropped
 * beside the chat never replaces the page. Returns whether files are over the page now.
 */
export function useFileIntake(on: boolean, pastedName: string, onFiles: (files: File[]) => void): boolean {
  const [over, setOver] = useState(false);
  const take = useEffectEvent((files: File[]) => {
    if (on && files.length > 0 && !document.querySelector('dialog:modal')) onFiles(files);
  });
  const show = useEffectEvent((next: boolean) => setOver(next && on));
  const named = useEffectEvent((file: File) => {
    // A screenshot is always called image.png: that would tell the student nothing.
    if (!/^image\.\w+$/.test(file.name)) return file;
    return new File([file], `${pastedName}.${file.name.split('.').pop()}`, { type: file.type, lastModified: file.lastModified });
  });

  useEffect(() => {
    const onOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      show(true);
    };
    const onLeave = (event: DragEvent) => {
      if (event.relatedTarget === null) show(false); // left the window, or Escape
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      show(false);
      take([...(event.dataTransfer?.files ?? [])]);
    };
    const onPaste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])];
      // Text copied from Word comes with a picture of itself: the text is meant.
      if (files.length === 0 || event.clipboardData?.types.includes('text/plain')) return;
      event.preventDefault();
      take(files.map(named));
    };
    document.addEventListener('dragover', onOver);
    document.addEventListener('dragleave', onLeave);
    document.addEventListener('drop', onDrop);
    document.addEventListener('paste', onPaste);
    return () => {
      document.removeEventListener('dragover', onOver);
      document.removeEventListener('dragleave', onLeave);
      document.removeEventListener('drop', onDrop);
      document.removeEventListener('paste', onPaste);
    };
  }, []);
  return over && on;
}
