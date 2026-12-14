import { test, type Browser, type BrowserContext } from '@playwright/test';

/**
 * Create a browser context with the current project's viewport and
 * device flags (correction D5).
 *
 * A manually created context defaults to 1280x720, so the
 * mobile-project tests that used `browser.newContext()` ran at a
 * desktop viewport even though the project is a Pixel 7. The `page`
 * fixture gets the project viewport automatically; a manual context
 * must ask for it. Every spec that logs in several users at once
 * (owner + borrower + admin) creates its contexts through here.
 */
export async function projectContext(browser: Browser): Promise<BrowserContext> {
  const use = test.info().project.use;
  return browser.newContext({
    ...(use.viewport !== undefined ? { viewport: use.viewport } : {}),
    ...(use.isMobile !== undefined ? { isMobile: use.isMobile } : {}),
    ...(use.hasTouch !== undefined ? { hasTouch: use.hasTouch } : {}),
    ...(use.userAgent !== undefined ? { userAgent: use.userAgent } : {}),
    ...(use.deviceScaleFactor !== undefined ? { deviceScaleFactor: use.deviceScaleFactor } : {}),
  });
}
