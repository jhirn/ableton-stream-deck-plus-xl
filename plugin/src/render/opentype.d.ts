declare module "opentype.js" {
  interface Path { toPathData(decimals?: number): string }
  interface Glyph { index: number }
  export interface Font {
    charToGlyph(c: string): Glyph;
    getAdvanceWidth(text: string, size: number): number;
    getPath(text: string, x: number, y: number, size: number): Path;
  }
  export function parse(buffer: ArrayBuffer): Font;
  const opentype: { parse: typeof parse };
  export default opentype;
}
