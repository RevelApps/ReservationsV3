import { fireEvent, screen, within } from '@testing-library/react';

/**
 * Opens a group of the guestit. one menu (OS-002) and returns it, or null when the user has no such group.
 * The shell starts compact, so a group's destinations are only in the document once the group is open.
 */
export async function openMenuGroup(name: string, menu: string | RegExp = 'Hoofdmenu'): Promise<HTMLElement | null> {
  const nav = await screen.findByRole('navigation', { name: menu });
  const button = within(nav).queryByRole('button', { name });
  if (!button) return null;
  if (button.getAttribute('aria-expanded') !== 'true') fireEvent.click(button);
  return screen.findByRole('group', { name });
}
