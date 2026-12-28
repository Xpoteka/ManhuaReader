/**
 * What the React Compiler's code asks for its memory (`react/compiler-runtime`), with the language in it (1.48.0).
 *
 * A compiled component keeps every text it made for as long as its props and state stay the same, and `t()` is
 * a plain function: after another language was chosen it would show the old texts. So each component also
 * listens to the language here, and one that finds its memory in another language forgets it. The components
 * themselves stay: their state, scroll places, typed text and the way back. It covers the helpers they call
 * too (dates, counts, labels), which no change to the components could.
 *
 * Metro gives this file to the code in `src` in place of React's (metro.config.js).
 */
const { useContext } = require('react');
const { c: memory } = require('react/compiler-runtime');

const { LanguageStamp } = require('./stamp');

/** How the compiler marks a place that holds nothing yet. */
const EMPTY = Symbol.for('react.memo_cache_sentinel');

exports.c = function c(size) {
  // eslint-disable-next-line react-hooks/rules-of-hooks -- called first thing in every compiled component, always
  const language = useContext(LanguageStamp);
  const $ = memory(size + 1);
  if ($[size] !== language) {
    for (let i = 0; i < size; i++) $[i] = EMPTY;
    $[size] = language;
  }
  return $;
};
