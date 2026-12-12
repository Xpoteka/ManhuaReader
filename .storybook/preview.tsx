import '../src/global.css';
import './fonts.css';

import type { Preview } from '@storybook/react-native-web-vite';
import { colorScheme } from 'nativewind';
import { View } from 'react-native';

import { ThemeChoiceContext } from '../src/shared/lib/theme';

/**
 * Each story is drawn on the page colour, in the theme the toolbar picks (Paper or Night).
 * `parameters.visual: false` leaves a story out of the screenshot comparison (.storybook/vitest.setup.ts).
 */
const preview: Preview = {
  globalTypes: {
    theme: {
      description: 'Ink & Seal theme',
      toolbar: {
        title: 'Theme',
        icon: 'mirror',
        items: [
          { value: 'light', title: 'Paper' },
          { value: 'dark', title: 'Night' },
        ],
        dynamicTitle: true,
      },
    },
  },
  // stories open at a phone's size (414 by 896), where most reading happens; the toolbar changes it
  initialGlobals: { theme: 'light', viewport: { value: 'mobile2', isRotated: false } },
  decorators: [
    (Story, { globals, parameters }) => {
      const dark = globals.theme === 'dark';
      colorScheme.set(dark ? 'dark' : 'light');
      return (
        <ThemeChoiceContext.Provider value={dark ? 'dark' : 'light'}>
          <View className={dark ? 'dark' : undefined} testID={parameters.visual === false ? 'story-moving' : 'story'}>
            <View className="bg-background p-4">
              <Story />
            </View>
          </View>
        </ThemeChoiceContext.Provider>
      );
    },
  ],
  parameters: {
    controls: { matchers: { color: /(background|color)$/i } },
    a11y: { test: 'todo' },
  },
};
export default preview;
