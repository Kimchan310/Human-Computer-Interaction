export type ExportBlock = { type: 'paragraph'; text: string } | { type: 'image'; url: string; caption: string };
export type ExportContent = { title: string; blocks: ExportBlock[]; html: string; plainText: string };
export const WRITE_URL: string;
export function imageUrl(value: string): string;
export function exportImageUrl(value: string): string;
export function serializeContent(input: { title: string; blocks: ExportBlock[] }): ExportContent;
