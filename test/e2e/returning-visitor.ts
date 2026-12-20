import { test as base } from '@playwright/test';

// Homepage interaction tests need a returning visitor. The live suite exercises
// dismissal itself, which can otherwise steal focus between keyboard actions.
export const test = base.extend({
  page: async ({ page }, use) => {
    await page.addInitScript(() => {
      const getItem = Storage.prototype.getItem;
      Storage.prototype.getItem = function (key) {
        return key.startsWith('wwfm:announcement:') ? 'dismissed' : getItem.call(this, key);
      };
    });
    await use(page);
  },
});

export { expect } from '@playwright/test';
