import type { Meta, StoryObj } from '@storybook/react-native-web-vite';

import { Button } from './button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from './card';
import { Text } from '@/shared/ui/atoms/text';

const meta = { title: 'Molecules/Card', component: Card } satisfies Meta<typeof Card>;
export default meta;
type Story = StoryObj<typeof meta>;

const body = (
  <>
    <CardHeader>
      <CardTitle>ManhuaScraper</CardTitle>
      <CardDescription>Requests, release dates and what is still downloading.</CardDescription>
    </CardHeader>
    <CardContent>
      <Text variant="ui">Connected to http://nas:8787</Text>
    </CardContent>
    <CardFooter>
      <Button title="Disconnect" variant="outline" size="sm" />
    </CardFooter>
  </>
);

export const Default: Story = { render: () => <Card>{body}</Card> };
export const Ruled: Story = { render: () => <Card ruled>{body}</Card> };
export const Night: Story = { ...Default, globals: { theme: 'dark' } };
