/**
 * The six Symbols of Ink & Seal, on a 48 grid: silence (nothing here), flash (new), sweat (slow or unsure),
 * vein (it failed), glint (done, caught up), asleep (offline). Classes: p = a panel filled with the ground and
 * ruled in ink, f = filled ink, s = a 3px round line, r = filled ink with a soft edge.
 */
export type SymbolPart =
  | { el: 'path'; cls: 'p' | 'f' | 's' | 'r'; d: string; sw?: number }
  | { el: 'circle'; cls: 'p' | 'f' | 's' | 'r'; cx: number; cy: number; r: number; sw?: number };

export const SYMBOLS = {
  "silence": [
    {
      "el": "path",
      "cls": "p",
      "d": "M24 6c11 0 19 6.5 19 15s-8 15-19 15c-2.3 0-4.5-.3-6.5-.8L8 42l3.2-9.2C7.3 30 5 25.8 5 21 5 12.5 13 6 24 6z"
    },
    {
      "el": "circle",
      "cls": "f",
      "cx": 16.0,
      "cy": 21.0,
      "r": 2.6
    },
    {
      "el": "circle",
      "cls": "f",
      "cx": 24.0,
      "cy": 21.0,
      "r": 2.6
    },
    {
      "el": "circle",
      "cls": "f",
      "cx": 32.0,
      "cy": 21.0,
      "r": 2.6
    }
  ],
  "flash": [
    {
      "el": "path",
      "cls": "p",
      "d": "M24 4.3L27.8 12.5L35.2 7.4L34.2 16.4L43.1 15.5L38 22.8L43.8 27.7L35.3 30.7L38.9 39L30.1 37.1L28.5 45.7L24 38L19.5 45.7L17.9 37.1L9.1 39L12.7 30.7L4.2 27.7L10 22.8L4.9 15.5L13.8 16.4L12.8 7.4L20.2 12.5z"
    },
    {
      "el": "path",
      "cls": "f",
      "d": "M24.34 12.71A2.5 2.5 0 0 0 22.01 15.36L22.4 25.1A1.5 1.5 0 0 0 24.73 26.25A1.5 1.5 0 0 0 25.39 25.2L26.98 15.53A2.5 2.5 0 0 0 24.34 12.71ZM26.09 31.24A2.4 2.4 0 0 0 22.37 29.4A2.4 2.4 0 0 0 22.64 33.55A2.4 2.4 0 0 0 26.09 31.24Z"
    }
  ],
  "sweat": [
    {
      "el": "path",
      "cls": "p",
      "d": "M24 5c7 10.5 12 17 12 24a12 12 0 0 1-24 0c0-7 5-13.5 12-24z"
    },
    {
      "el": "path",
      "cls": "s",
      "d": "M18.5 29a5.5 5.5 0 0 0 4 5.3"
    }
  ],
  "vein": [
    {
      "el": "path",
      "cls": "s",
      "sw": 4.5,
      "d": "M9 20c7 0 11-4 11-11M39 20c-7 0-11-4-11-11M9 28c7 0 11 4 11 11M39 28c-7 0-11 4-11 11"
    }
  ],
  "glint": [
    {
      "el": "path",
      "cls": "r",
      "d": "M22 4c1.8 11 5 14.2 16 16-11 1.8-14.2 5-16 16-1.8-11-5-14.2-16-16 11-1.8 14.2-5 16-16z"
    },
    {
      "el": "path",
      "cls": "r",
      "d": "M38 29c.9 5 2.1 6.1 7 7-4.9.9-6.1 2.1-7 7-.9-4.9-2.1-6.1-7-7 4.9-.9 6.1-2.1 7-7z"
    }
  ],
  "asleep": [
    {
      "el": "path",
      "cls": "s",
      "d": "M6 26h12L6 42h12"
    },
    {
      "el": "path",
      "cls": "s",
      "sw": 2.6,
      "d": "M22 14h9l-9 12h9"
    },
    {
      "el": "path",
      "cls": "s",
      "sw": 2.2,
      "d": "M34 5h7l-7 9h7"
    }
  ]
} satisfies Record<string, SymbolPart[]>;

export type SymbolName = keyof typeof SYMBOLS;
