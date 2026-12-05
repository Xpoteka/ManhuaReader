import { BookOpen, CircleAlert, KeyRound, Lock, Server, User } from 'lucide-react-native';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Icon } from '@/components/ui/icon';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/misc';
import { Text } from '@/components/ui/text';
import { useSession } from '@/lib/session';

export default function Login() {
  const { signIn, signInWithKey, suggestedServer } = useSession();
  const [server, setServer] = useState(suggestedServer);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [useKey, setUseKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      if (useKey) await signInWithKey(server, apiKey);
      else await signIn(server, username, password);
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
                <Text className="text-center text-sm text-muted-foreground">Read your ManhuaScraper library anywhere.</Text>
              </View>
            </View>

            <Card>
              <CardHeader>
                <CardTitle>Sign in</CardTitle>
                <CardDescription>{useKey ? 'Use the API key of your ManhuaScraper.' : 'Use your ManhuaScraper user name and password.'}</CardDescription>
              </CardHeader>
              <CardContent className="gap-4">
                <View className="gap-1.5">
                  <Label>Server address</Label>
                  <Input
                    testID="server"
                    icon={Server}
                    value={server}
                    onChangeText={setServer}
                    placeholder="http://10.10.10.47:8787"
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    inputMode="url"
                    textContentType="URL"
                  />
                </View>

                {useKey ? (
                  <View className="gap-1.5">
                    <Label>API key</Label>
                    <Input
                      testID="apikey"
                      icon={KeyRound}
                      value={apiKey}
                      onChangeText={setApiKey}
                      placeholder="Settings › Security in ManhuaScraper"
                      autoCapitalize="none"
                      autoCorrect={false}
                      secureTextEntry
                      onSubmitEditing={submit}
                    />
                  </View>
                ) : (
                  <>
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
                        autoComplete="current-password"
                        textContentType="password"
                        onSubmitEditing={submit}
                      />
                    </View>
                  </>
                )}

                {error ? (
                  <View testID="login-error" className="flex-row items-start gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 p-3">
                    <Icon as={CircleAlert} size={16} className="mt-0.5 text-destructive" />
                    <Text className="flex-1 text-sm">{error}</Text>
                  </View>
                ) : null}

                <Button testID="sign-in" title="Sign in" size="lg" onPress={submit} busy={busy} className="mt-1" />
                <Button variant="link" size="sm" title={useKey ? 'Use user name and password' : 'Use the API key instead'} onPress={() => setUseKey(!useKey)} />
              </CardContent>
            </Card>

            <Text className="px-4 text-center text-xs leading-5 text-muted-foreground">
              This device gets its own sign-in for a year. Changing your password or “Log out everywhere” in ManhuaScraper signs it out.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
