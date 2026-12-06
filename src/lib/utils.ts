import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/** tailwind-merge told about the design system's own scales, so `border-rule` is a width, not a colour. */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      'border-w': [{ border: ['rule', 'heavy', 'hairline'] }],
      'border-w-x': [{ 'border-x': ['rule', 'heavy', 'hairline'] }],
      'border-w-y': [{ 'border-y': ['rule', 'heavy', 'hairline'] }],
      'border-w-t': [{ 'border-t': ['rule', 'heavy', 'hairline'] }],
      'border-w-r': [{ 'border-r': ['rule', 'heavy', 'hairline'] }],
      'border-w-b': [{ 'border-b': ['rule', 'heavy', 'hairline'] }],
      'border-w-l': [{ 'border-l': ['rule', 'heavy', 'hairline'] }],
      'font-family': [{ font: ['display', 'sans', 'body', 'strong', 'heading'] }],
    },
  },
});

/** Joins Tailwind classes; later ones win over earlier ones (shadcn/ui's `cn`). */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
