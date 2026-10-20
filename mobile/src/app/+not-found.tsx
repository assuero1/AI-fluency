import { Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '@/components/AppText';
import { router } from 'expo-router';

import { colors, radii } from '@/theme/tokens';

export default function NotFoundScreen() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>Página não encontrada</Text>
      <Text style={styles.copy}>O endereço que você tentou abrir não existe ou foi movido.</Text>
      <Pressable accessibilityRole="button" onPress={() => router.replace('/')} style={styles.button}>
        <Text style={styles.buttonText}>Voltar ao início</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 13, padding: 28, backgroundColor: colors.background },
  title: { color: colors.text, fontSize: 24, fontWeight: '900', textAlign: 'center' },
  copy: { color: colors.muted, fontSize: 16, lineHeight: 23, textAlign: 'center' },
  button: { minHeight: 50, justifyContent: 'center', marginTop: 8, paddingHorizontal: 24, borderRadius: radii.medium, backgroundColor: colors.brand, borderBottomWidth: 3, borderBottomColor: colors.brandDeep },
  buttonText: { color: '#FFFFFF', fontWeight: '900' },
});
