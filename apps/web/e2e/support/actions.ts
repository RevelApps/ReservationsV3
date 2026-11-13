import { expect, type Page } from '@playwright/test';
import type { Person } from './environment';

export async function signIn(page: Page, person: Person) {
  await page.goto('/login');
  await page.getByLabel('E-mailadres').fill(person.email);
  await page.getByLabel('Wachtwoord', { exact: true }).fill(person.password);
  await page.getByRole('button', { name: 'Inloggen' }).click();
}

export async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Gebruikersmenu' }).click();
  await page.getByRole('menuitem', { name: 'Uitloggen' }).click();
  await expect(page.getByText('Je bent uitgelogd.')).toBeVisible();
}
