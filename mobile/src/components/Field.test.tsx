import { describe, expect, it } from 'vitest';
import { translateUi } from '@talkito/contracts';

describe('password visibility labels', () => {
  it.each([
    ['pt-BR', 'Mostrar', 'Ocultar', 'Mostrar senha', 'Ocultar senha'],
    ['en-US', 'Show', 'Hide', 'Show password', 'Hide password'],
    ['es-ES', 'Mostrar', 'Ocultar', 'Mostrar contraseña', 'Ocultar contraseña'],
  ] as const)('provides visible and accessible labels for %s', (locale, show, hide, showLabel, hideLabel) => {
    expect(translateUi(locale, 'auth.showPassword')).toBe(show);
    expect(translateUi(locale, 'auth.hidePassword')).toBe(hide);
    expect(translateUi(locale, 'auth.showPasswordLabel')).toBe(showLabel);
    expect(translateUi(locale, 'auth.hidePasswordLabel')).toBe(hideLabel);
  });
});
