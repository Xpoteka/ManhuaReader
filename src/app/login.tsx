import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Mark } from '@/components/ui/mark';
import { Text } from '@/components/ui/text';
import { ApiError, Client, normalizeServer } from '@/lib/api';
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
  /** The account has two-step sign-in: the server asked for the code from the authenticator app. */
  const [needCode, setNeedCode] = useState(false);
  const [code, setCode] = useState('');
  /** Away from the server's home network, the first account needs the setup code from the server's log. */
  const [needSetupCode, setNeedSetupCode] = useState(false);
  const [setupCode, setSetupCode] = useState('');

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
        .then((info) => {
          setFirstAccount(info.setup_required);
          setNeedSetupCode(!!info.setup_code_required);
        })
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
        await setup(server, username, password, needSetupCode ? setupCode : undefined);
      } else {
        const info = await new Client(normalizeServer(server), null).serverInfo();
        if (info.setup_required) {
          setFirstAccount(true);
          throw new Error('This server has no account yet. Create the first one: it can manage the others.');
        }
        await signIn(server, username, password, needCode ? code : undefined);
      }
    } catch (e) {
      if (e instanceof ApiError && e.body.two_factor_required) {
        // First time: just ask for the code, no error yet.
        if (!needCode) {
          setNeedCode(true);
          return;
        }
        setCode('');
      }
      if (e instanceof ApiError && e.body.setup_code_required) setNeedSetupCode(true);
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
                onChangeText={(t) => {
                  setUsername(t);
                  setNeedCode(false);
                }}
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
                onSubmitEditing={firstAccount || needCode ? undefined : submit}
              />
              {needCode && !firstAccount ? (
                <View className="gap-1.5">
                  <Input
                    testID="two-factor-code"
                    label="Code from your authenticator app"
                    icon="lock"
                    value={code}
                    onChangeText={setCode}
                    placeholder="123456"
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="one-time-code"
                    textContentType="oneTimeCode"
                    inputMode="numeric"
                    autoFocus
                    onSubmitEditing={submit}
                  />
                  <Text variant="caption" className="text-muted-foreground">
                    Lost your phone? Type one of your recovery codes instead, like k7mq-x2pd.
                  </Text>
                </View>
              ) : null}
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
              {firstAccount && needSetupCode ? (
                <View className="gap-1.5">
                  <Input
                    testID="setup-code"
                    label="Setup code"
                    icon="key"
                    value={setupCode}
                    onChangeText={setSetupCode}
                    autoCapitalize="none"
                    autoCorrect={false}
                    onSubmitEditing={submit}
                  />
                  <Text variant="caption" className="text-muted-foreground">
                    You are not on the server’s home network. The setup code is in the ManhuaReader server’s log (TrueNAS: Apps › manhuareader › Logs).
                  </Text>
                </View>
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
                This device stays signed in while you use it (up to a year; 90 days unused ends it). Changing your password, or signing it out in Settings, ends it.
              </Text>
            ) : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
