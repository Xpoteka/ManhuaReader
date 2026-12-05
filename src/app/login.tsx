import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Icon, T } from '@/components/ui';
import { useSession } from '@/lib/session';
import { radius, useColors } from '@/lib/theme';

export default function Login() {
  const c = useColors();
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

  const input = [styles.input, { backgroundColor: c.card, borderColor: c.border, color: c.text }];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.form}>
            <View style={styles.brand}>
              <Icon name="book-open-page-variant" size={44} color={c.accent} />
              <T bold size={26}>ManhuaReader</T>
              <T muted style={{ textAlign: 'center' }}>Sign in to your ManhuaScraper to read your library.</T>
            </View>

            <T bold>ManhuaScraper address</T>
            <TextInput
              testID="server"
              style={input}
              value={server}
              onChangeText={setServer}
              placeholder="http://10.10.10.47:8787"
              placeholderTextColor={c.muted}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              inputMode="url"
              textContentType="URL"
            />

            {useKey ? (
              <>
                <T bold>API key</T>
                <TextInput
                  testID="apikey"
                  style={input}
                  value={apiKey}
                  onChangeText={setApiKey}
                  placeholder="From Settings › Security in ManhuaScraper"
                  placeholderTextColor={c.muted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  secureTextEntry
                  onSubmitEditing={submit}
                />
              </>
            ) : (
              <>
                <T bold>User name</T>
                <TextInput
                  testID="username"
                  style={input}
                  value={username}
                  onChangeText={setUsername}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="username"
                  textContentType="username"
                />
                <T bold>Password</T>
                <TextInput
                  testID="password"
                  style={input}
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry
                  autoComplete="current-password"
                  textContentType="password"
                  onSubmitEditing={submit}
                />
              </>
            )}

            {error ? (
              <View testID="login-error" style={[styles.error, { borderColor: c.danger }]}>
                <Icon name="alert-circle-outline" size={18} color={c.danger} />
                <T style={{ flex: 1 }}>{error}</T>
              </View>
            ) : null}

            <Button testID="sign-in" title="Sign in" onPress={submit} busy={busy} style={{ marginTop: 8 }} />
            <Pressable onPress={() => setUseKey(!useKey)} style={{ alignSelf: 'center', padding: 8 }}>
              <T style={{ color: c.accent }}>{useKey ? 'Use user name and password' : 'Use the API key instead'}</T>
            </Pressable>
            <T muted size={13} style={{ textAlign: 'center' }}>
              This device gets its own sign-in for a year. Changing your password or “Log out everywhere” in
              ManhuaScraper signs it out.
            </T>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, justifyContent: 'center', padding: 20 },
  form: { width: '100%', maxWidth: 420, alignSelf: 'center', gap: 8 },
  brand: { alignItems: 'center', gap: 6, marginBottom: 20 },
  input: { borderWidth: 1, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 11, fontSize: 16, marginBottom: 6 },
  error: { flexDirection: 'row', gap: 8, alignItems: 'center', borderWidth: 1, borderRadius: radius.md, padding: 10 },
});
