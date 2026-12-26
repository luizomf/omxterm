// Restty took whole blocks for emoji (U+2300–23FF, U+2600–27BF and more), so a
// character that Unicode shows as text, one cell wide, was drawn by the color
// emoji font over the next letter: Claude Code's ⏺, say. Ask Unicode instead.
// Without a text glyph in any font, the color one is still used.
//
// The media and clock symbols and the keyboard are wider than a cell in most
// fonts, and Noto Sans Symbols 2 sets them too high. Listed as symbols, they are
// fitted to the cell and drawn on the baseline.
//
// Bold and italic in those blocks thickened or slanted the regular glyph, as for
// any emoji Restty found no color font for. Keep that: Fira Code Bold repeats the
// regular ❯, Starship's prompt, so from the bold face it wouldn't look bold.
export const emojiPresentationCorrections = [
  {
    original: `  for (let i = 0;i < chars.length; i += 1) {
    const cp = chars[i].codePointAt(0) ?? 0;
    if (isLikelyEmojiCodepoint2(cp))
      return "emoji";
  }
  return "auto";`,
    corrected: `  if (chars.some((char) => /\\p{Emoji_Presentation}/u.test(char)))
    return "emoji";
  return /^\\p{Extended_Pictographic}/u.test(text) ? "text" : "auto";`,
  },
  {
    original: `var RENDERER_SYMBOL_FALLBACK_RANGES = [
`,
    corrected: `var RENDERER_SYMBOL_FALLBACK_RANGES = [
  [0x2328, 0x2328],
  [0x23e9, 0x23fa],
`,
  },
  {
    original: `const styleHintsEnabled = stylePreference !== "regular" && presentation !== "emoji" && !nerdSymbol;`,
    corrected: `const styleHintsEnabled = stylePreference !== "regular" && presentation !== "emoji" && !nerdSymbol && !chars.some((ch) => isLikelyEmojiCodepoint2(ch.codePointAt(0) ?? 0));`,
  },
];
