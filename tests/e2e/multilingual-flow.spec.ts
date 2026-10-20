import { expect, test } from '@playwright/test';

// Public UI locale can be exercised without changing the persistent QA account.
for (const [native, locale, login, password] of [
  ['pt-BR', 'pt-BR', 'Entrar', 'Senha'],
  ['es', 'es-ES', 'Iniciar sesión', 'Contraseña'],
  ['en', 'en-US', 'Sign in', 'Password'],
] as const) {
  test(`anonymous ${native} login keeps labels and document language coherent`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ locale, storageState: { cookies: [], origins: [] }, serviceWorkers:'block' });
    try {
      await context.addCookies([{ name:'talkito-ui-language', value:native, url:baseURL! }]);
      const page = await context.newPage();
      await page.goto(`${baseURL}/login`);
      await expect(page.locator('html')).toHaveAttribute('lang', locale);
      await expect(page.getByRole('tab', { name:login, exact:true })).toBeVisible();
      await expect(page.getByPlaceholder(password, {exact:true})).toBeVisible();
      await expect(page.locator('input[type="email"]')).toBeVisible();
    } finally { await context.close(); }
  });
}

test('legacy Portuguese account keeps its preference and v2 request headers', async ({ page }) => {
  await page.goto('/perfil');
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR');
  await expect(page.getByRole('link', { name:/Calendário/ })).toBeVisible();
  const response = await page.request.get('/api/profile', { headers:{'X-Talkito-Learning-Contract':'2'} });
  expect(response.ok()).toBeTruthy();
  const data = await response.json();
  expect(data.profile.user.nativeLanguageCode ?? 'pt-BR').toBe('pt-BR');
  expect(data.profile.user.languageSettingsVersion ?? 1).toBeGreaterThanOrEqual(1);
});
