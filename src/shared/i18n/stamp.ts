/**
 * The language the screens are drawn in, for whoever draws texts (1.48.0). Compiled components listen by
 * themselves (compilerRuntime.js); the few the React Compiler leaves alone call `useLanguageStamp()`, and name
 * it in the dependencies of a `useMemo` that makes texts. A test finds the ones that forgot (server/test/compiled.test.ts).
 */
import { createContext, useContext } from 'react';

export const LanguageStamp = createContext('en');
export const useLanguageStamp = (): string => useContext(LanguageStamp);
