// Small files that are what they say, by their first bytes.

export const pdf = (name: string) => new File(['%PDF-1.7 test'], name, { type: 'application/pdf', lastModified: 1 });
export const png = (name: string) => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])], name, { type: 'image/png', lastModified: 1 });
