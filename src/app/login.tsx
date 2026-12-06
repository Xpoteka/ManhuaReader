import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Mark } from '@/components/ui/mark';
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
  const [mismatch, setMismatch] = useState(false);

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
    setMismatch(false);
    try {
      if (firstAccount) {
        if (password !== confirm) {
          setMismatch(true);
          return;
        }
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
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1">
        <ScrollView contentContainerClassName="flex-grow justify-center px-6 py-10" keyboardShouldPersistTaps="handled">
          <View className="w-full max-w-[400px] gap-6 self-center">
            {firstAccount ? (
              <View className="gap-4">
                <View className="flex-row items-center gap-3">
                  <Mark size={56} />
                  <Text variant="title" className="leading-[56px]">
                    ManhuaReader
                  </Text>
                </View>
                <View className="gap-1">
                  <Text variant="heading" testID="setup-title">
                    Create the first account
                  </Text>
                  <Text variant="muted">
                    This ManhuaReader has no accounts yet. The first one is an admin: it adds the others and connects ManhuaScraper.
                  </Text>
                </View>
              </View>
            ) : (
              <View className="items-center gap-2">
                <Mark size={56} />
                <Text variant="title-xl" className="text-center">
                  ManhuaReader
                </Text>
                <Text variant="muted" className="text-center">
                  Read your library anywhere.
                </Text>
              </View>
            )}

            <View className="gap-4">
              {!sameOrigin ? (
                <Input
                  testID="server"
                  label="ManhuaReader server"
                  icon="server"
                  value={server}
                  onChangeText={setServer}
                  placeholder="http://10.10.10.47:8788"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  inputMode="url"
                  textContentType="URL"
                />
              ) : null}
              <Input
                testID="username"
                label="User name"
                icon="user"
                value={username}
                onChangeText={setUsername}
                autoCapitalize="none"
                autoCorrect={false}
                autoComplete="username"
                textContentType="username"
              />
              <Input
                testID="password"
                label="Password"
                icon="lock"
                value={password}
                onChangeText={setPassword}
                secureTextEntry
                autoComplete={firstAccount ? 'new-password' : 'current-password'}
                textContentType={firstAccount ? 'newPassword' : 'password'}
                onSubmitEditing={firstAccount ? undefined : submit}
              />
              {firstAccount ? (
                <Input
                  testID="confirm"
                  label="Repeat the password"
                  icon="lock"
                  value={confirm}
                  onChangeText={(t) => {
                    setConfirm(t);
                    setMismatch(false);
                  }}
                  secureTextEntry
                  autoComplete="new-password"
                  textContentType="newPassword"
                  onSubmitEditing={submit}
                  error={mismatch ? 'The two passwords are not the same.' : undefined}
                />
              ) : null}

              {error ? (
                <View testID="login-error" className="flex-row items-start gap-2.5 rounded-md border-rule border-destructive bg-card p-3">
                  <Icon name="alert" size={16} className="mt-0.5 text-destructive" />
                  <Text variant="ui" className="flex-1">
                    {error}
                  </Text>
                </View>
              ) : null}

              <Button testID="sign-in" title={firstAccount ? 'Create account' : 'Sign in'} size="lg" onPress={submit} busy={busy} className="mt-1" />
            </View>

            {!firstAccount ? (
              <Text variant="caption" className="px-4 text-center text-muted-foreground">
                This device stays signed in for a year. Changing your password, or an admin signing you out, ends it.
              </Text>
            ) : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
