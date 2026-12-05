import { BookOpen, CircleAlert, Lock, Server, User } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/misc';
import { Text } from '@/components/ui/text';
import { Client, normalizeServer } from '@/lib/api';
import { useSession } from '@/lib/session';

export default function Login() {
  const { signIn, setup, suggestedServer, sameOrigin } = useSession();
  const [server, setServer] = useState(suggestedServer);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  /** The server has no account yet: this form makes the first one (an admin). */
  const [firstAccount, setFirstAccount] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Ask the server whether it still needs its first account (right away on the web app's own server).
  useEffect(() => {
    if (!server) return;
    let url: string;
    try {
      url = normalizeServer(server);
    } catch {
      return;
    }
    const t = setTimeout(() => {
      new Client(url, null)
        .serverInfo()
        .then((info) => setFirstAccount(info.setup_required))
        .catch(() => setFirstAccount(false));
    }, sameOrigin ? 0 : 600);
    return () => clearTimeout(t);
  }, [server, sameOrigin]);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      if (firstAccount) {
        if (password !== confirm) throw new Error('The two passwords are not the same');
        await setup(server, username, password);
      } else {
        const info = await new Client(normalizeServer(server), null).serverInfo();
        if (info.setup_required) {
          setFirstAccount(true);
          throw new Error('This server has no account yet. Create the first one: it can manage the others.');
        }
        await signIn(server, username, password);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView className="flex-1 bg-background">
      {Platform.OS === 'web' ? (
        <View pointerEvents="none" className="absolute -top-40 left-1/2 h-96 w-96 -translate-x-48 rounded-full bg-primary/20 blur-3xl" />
      ) : null}
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1">
        <ScrollView contentContainerClassName="flex-grow justify-center p-5" keyboardShouldPersistTaps="handled">
          <View className="w-full max-w-[420px] gap-6 self-center">
            <View className="items-center gap-3">
              <View className="h-14 w-14 items-center justify-center rounded-2xl bg-primary shadow-lg shadow-primary/40">
                <Icon as={BookOpen} size={28} className="text-primary-foreground" />
              </View>
              <View className="items-center gap-1">
                <Text variant="h2">ManhuaReader</Text>
                <Text className="text-center text-sm text-muted-foreground">Read your manhua library anywhere.</Text>
              </View>
            </View>

            <Card>
              <CardHeader>
                <CardTitle>{firstAccount ? 'Create the first account' : 'Sign in'}</CardTitle>
                <CardDescription>
                  {firstAccount
                    ? 'This ManhuaReader has no accounts yet. The first one is an admin: it adds the others and connects ManhuaScraper.'
                    : 'Use your ManhuaReader user name and password.'}
                </CardDescription>
              </CardHeader>
              <CardContent className="gap-4">
                {!sameOrigin ? (
                  <View className="gap-1.5">
                    <Label>ManhuaReader server</Label>
                    <Input
                      testID="server"
                      icon={Server}
                      value={server}
                      onChangeText={setServer}
                      placeholder="http://10.10.10.47:8788"
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardType="url"
                      inputMode="url"
                      textContentType="URL"
                    />
                  </View>
                ) : null}

                <View className="gap-1.5">
                  <Label>User name</Label>
                  <Input
                    testID="username"
                    icon={User}
                    value={username}
                    onChangeText={setUsername}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="username"
                    textContentType="username"
                  />
                </View>
                <View className="gap-1.5">
                  <Label>Password</Label>
                  <Input
                    testID="password"
                    icon={Lock}
                    value={password}
                    onChangeText={setPassword}
                    secureTextEntry
                    autoComplete={firstAccount ? 'new-password' : 'current-password'}
                    textContentType={firstAccount ? 'newPassword' : 'password'}
                    onSubmitEditing={firstAccount ? undefined : submit}
                  />
                </View>
                {firstAccount ? (
                  <View className="gap-1.5">
                    <Label>Repeat the password</Label>
                    <Input
                      testID="confirm"
                      icon={Lock}
                      value={confirm}
                      onChangeText={setConfirm}
                      secureTextEntry
                      autoComplete="new-password"
                      textContentType="newPassword"
                      onSubmitEditing={submit}
                    />
                  </View>
                ) : null}

                {error ? (
                  <View testID="login-error" className="flex-row items-start gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 p-3">
                    <Icon as={CircleAlert} size={16} className="mt-0.5 text-destructive" />
                    <Text className="flex-1 text-sm">{error}</Text>
                  </View>
                ) : null}

                <Button testID="sign-in" title={firstAccount ? 'Create account' : 'Sign in'} size="lg" onPress={submit} busy={busy} className="mt-1" />
              </CardContent>
            </Card>

            <Text className="px-4 text-center text-xs leading-5 text-muted-foreground">
              This device stays signed in for a year. Changing your password, or an admin signing you out, ends it.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
