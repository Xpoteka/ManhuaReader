/**
 * The see-through material of what floats over the page: the tab bar, the search button and the search
 * field (1.42.0). On iPhones and iPads with iOS 26 it is Apple's own Liquid Glass (glass.ios.tsx). Here,
 * on the web, it is paper you can see the page through, blurred, with light on its upper edge; on Android
 * thin paper without the blur.
 *
 * Never fade a Glass or anything around it (`opacity` below 1): iOS stops drawing the glass. Fade what is in it.
 */
export { PaperGlass as Glass, type GlassProps } from './paper-glass';
